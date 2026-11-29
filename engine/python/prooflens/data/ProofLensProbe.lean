/-!
# The ProofLens probe

Body of the probe that `prooflens probe` runs inside a Lean project. The CLI prepends
`import Lean` and the project's modules and runs the result with `lake env lean`, so this file
has no imports of its own and is not built as part of any library.

Input: the JSON query named by `PROOFLENS_QUERY`. Output: JSON lines written to the file named
by `PROOFLENS_OUT`, one record per request and one per declaration of the definition closure,
and last a `done` record with the number of bytes written before it.

For a specification the record holds two representations of the proposition:

* the verification representation: the declaration, its axioms, the constants it uses, its
  structural hashes (`legacy_hash`, a 128-bit structural hash kept for compatibility with
  existing review markers, and `canon`, a canonical serialisation the CLI hashes with SHA-256),
  and each application of a totalised operation (a supremum, a division, an integral) with the
  type it is taken in (`order_ops`);
* the inspection representation: the body of the definition as one tree of its binders and
  connectives, with the binders that open it (universal variables, hypotheses, instances,
  existential witnesses) and its conclusion read off the same tree, each part pretty-printed with
  the constants it mentions marked for navigation.
-/

open Lean Meta Elab

namespace ProofLensProbe

/-! ## The query -/

structure Request where
  kind : String
  name : String
  spec : Option String := none
  /-- For `apps`: the declarations to look in, with the constants Lean generated for them;
  every declaration of the project if none. -/
  callers : Option (Array String) := none
  /-- For `names`: the names to resolve. -/
  names : Option (Array String) := none
  /-- For `proof-facts`: the page asked for, the facts after the one with this index and those
  at or under this term position (a fact's `at`, such as an application's); from the first fact
  of the whole proof if none. -/
  facts_after : Option Nat := none
  facts_within : Option String := none
  /-- For `accept-from`: the propositions the theorem assumes, in order. -/
  assumes : Option (Array String) := none
  /-- For `atlas`: whether each user-facing constant's statement is printed (the slow part). -/
  statements : Option Bool := none
  /-- For `dependencies`: each library root of a package the project requires, other than
  Mathlib, with its package (`Root=package`), and whether to read every project constant
  rather than those whose records the session wrote. -/
  roots : Option (Array String) := none
  every : Option Bool := none
  deriving FromJson, Inhabited

structure Query where
  scope_roots : Array String
  spec_prefix : String
  accept_prefix : String
  /-- Every prefix of the statement layer, and of the proof layer, when a layer has several;
  `spec_prefix`, `accept_prefix` alone if none. -/
  spec_prefixes : Option (Array String) := none
  accept_prefixes : Option (Array String) := none
  allowed_axioms : Array String
  requests : Array Request
  /-- Each request's heartbeat budget, in thousands as `maxHeartbeats`; Lean's default if none. -/
  max_heartbeats : Option Nat := none
  /-- The most nodes of a proof term, and the most facts, a `proof-facts` request walks and
  reports; the probe's defaults if none. -/
  facts_nodes : Option Nat := none
  facts_items : Option Nat := none
  /-- The modules whose declarations the module-wide requests (`index`, `moddocs`, `refs`,
  `atlas`, `outside`) walk: the session's own, not every project module it imports; all of
  them if none. -/
  walk_modules : Option (Array String) := none
  deriving FromJson, Inhabited

/-- The module prefixes of a layer: the listed ones, or the single one when none are listed. -/
def layerPrefixes (one : String) (many : Option (Array String)) : Array Name :=
  match many with
  | some ps => if ps.isEmpty then #[one.toName] else ps.map (·.toName)
  | none => #[one.toName]

def Query.specLayer (q : Query) : Array Name := layerPrefixes q.spec_prefix q.spec_prefixes

def Query.acceptLayer (q : Query) : Array Name := layerPrefixes q.accept_prefix q.accept_prefixes

/-- Whether a module lies in a layer: under one of the layer's prefixes. -/
def inLayer (layer : Array Name) (mod : Name) : Bool := layer.any (·.isPrefixOf mod)

/-- Runs `x` with a heartbeat budget of `n` thousand heartbeats when one is given. -/
def withBudget (n? : Option Nat) (x : MetaM α) : MetaM α :=
  match n? with
  | some n => withTheReader Core.Context (fun c => { c with maxHeartbeats := n * 1000 }) x
  | none => x

/-- The most sub-terms of one expression Lean prints (`pp.maxSteps`): far more than anyone could
read, so that no expression is cut short; a request's heartbeat budget bounds the time printing
takes. -/
def printSteps : Nat := 1000000000

/-- The options every expression is printed with: no sub-term is replaced by `⋯` for its depth
(`pp.deepTerms`) or for the size of the whole expression (`pp.maxSteps`), so that a statement a
reviewer reads is the complete elaborated term. A proof inside an expression is still printed as
`⋯` (`pp.proofs`): which proof it is changes nothing a statement says, and fingerprints erase
proofs too. The options are set by name, so that the probe builds on every Lean version. -/
def printInFull (o : Options) : Options :=
  (o.setBool `pp.deepTerms true).insert `pp.maxSteps (.ofNat printSteps)

/-! ## Environment helpers -/

def moduleOf (env : Environment) (n : Name) : Name :=
  match env.getModuleIdxFor? n with
  | some idx => env.header.moduleNames[idx.toNat]!
  | none => `«this file»

def inScope (roots : Array Name) (env : Environment) (n : Name) : Bool :=
  roots.contains (moduleOf env n).getRoot

/-- Whether a module is one whose declarations the module-wide requests walk: one of the
session's own modules when the query names them (`walk_modules`), else any. -/
def walkTest (walk : Option (Array String)) : Name → Bool :=
  match walk with
  | none => fun _ => true
  | some ms =>
    let set : Std.HashSet Name := ms.foldl (fun s m => s.insert m.toName) {}
    fun m => set.contains m

/-- Whether a constant is declared in a module of `roots`, by module index: one lookup per
constant, for the hundreds of thousands of references a large project has. -/
def scopeTest (roots : Array Name) : CoreM (Name → Bool) := do
  let env ← getEnv
  let names := env.header.moduleNames
  let mut inside : Std.HashSet Nat := {}
  for i in [:names.size] do
    if roots.contains names[i]!.getRoot then inside := inside.insert i
  return fun n => match env.getModuleIdxFor? n with
    | some i => inside.contains i.toNat
    | none => false

def kindOf : ConstantInfo → String
  | .thmInfo _ => "theorem" | .defnInfo _ => "def" | .inductInfo _ => "inductive"
  | .ctorInfo _ => "ctor" | .opaqueInfo _ => "opaque" | .recInfo _ => "rec"
  | .axiomInfo _ => "axiom" | .quotInfo _ => "quot"

def rangeJson (n : Name) : MetaM Json := do
  match ← findDeclarationRanges? n with
  | some r => return Json.mkObj [("line", r.range.pos.line), ("end_line", r.range.endPos.line)]
  | none => return Json.null

/-! ## Proof erasure and fingerprints -/

/-- The expression with every proof replaced by one constant, so that hashes see statements and
data only. -/
def erase (e : Expr) : MetaM Expr := do
  let e ← instantiateMVars e
  transform e (pre := fun x => do
    if x.isFVar || x.isBVar || x.isSort then return .continue
    let p ← try isProof x catch _ => pure false
    if p then return .done (mkConst `«erased proof»)
    return .continue)

/-- A 64-bit structural hash, blind to binder
names and metadata; its form is fixed so that existing review markers keep matching. -/
partial def deepHash (e : Expr) : StateM (Std.HashMap Expr UInt64) UInt64 := do
  if let some h := (← get)[e]? then return h
  let h ← match e with
    | .bvar i => pure (mixHash 11 (hash i))
    | .fvar i => pure (mixHash 13 (hash i.name.toString))
    | .mvar i => pure (mixHash 17 (hash i.name.toString))
    | .sort l => pure (mixHash 19 (hash (toString l)))
    | .const n ls => pure (mixHash 23 (mixHash (hash n.toString) (hash (toString ls))))
    | .lit (.natVal k) => pure (mixHash 29 (hash k))
    | .lit (.strVal t) => pure (mixHash 31 (hash t))
    | .mdata _ b => deepHash b
    | .app f a => do pure (mixHash 37 (mixHash (← deepHash f) (← deepHash a)))
    | .lam _ t b bi => do
      pure (mixHash 41 (mixHash (hash (toString (repr bi)))
        (mixHash (← deepHash t) (← deepHash b))))
    | .forallE _ t b bi => do
      pure (mixHash 43 (mixHash (hash (toString (repr bi)))
        (mixHash (← deepHash t) (← deepHash b))))
    | .letE _ t v b _ => do
      pure (mixHash 47 (mixHash (← deepHash t) (mixHash (← deepHash v) (← deepHash b))))
    | .proj s i b => do
      pure (mixHash 53 (mixHash (hash s.toString) (mixHash (hash i) (← deepHash b))))
  modify (·.insert e h)
  return h

/-- The first `n` characters of `s`. (`String.take` returns a slice on some Lean versions and a
string on others; this is the same on all.) -/
def prefixOf (s : String) (n : Nat) : String :=
  (s.toList.take n).foldl String.push ""

def hex (h : UInt64) : String :=
  let s := (Nat.toDigits 16 h.toNat).foldl String.push ""
  "".pushn '0' (16 - s.length) ++ s

/-- State of the canonical serialisation: the index of every node already emitted. -/
structure CanonState where
  ids : Std.HashMap Expr Nat := {}
  lines : Array String := #[]

/-- Canonical serialisation of an expression as a table of shared nodes, in post-order. Binder
names and metadata are omitted; binder kinds, constants, universe levels and literals are kept.
The table form keeps the size linear in the number of distinct subterms. -/
partial def canon (e : Expr) : StateM CanonState Nat := do
  if let some i := (← get).ids[e]? then return i
  let line ← match e with
    | .bvar i => pure s!"bvar {i}"
    | .fvar i => pure s!"fvar {i.name}"
    | .mvar i => pure s!"mvar {i.name}"
    | .sort l => pure s!"sort {l}"
    | .const n ls => pure s!"const {n} {ls}"
    | .lit (.natVal k) => pure s!"nat {k}"
    | .lit (.strVal t) => pure s!"str {(toJson t).compress}"
    | .mdata _ b => return ← canon b
    | .app f a => do pure s!"app {← canon f} {← canon a}"
    | .lam _ t b bi => do pure s!"lam {repr bi} {← canon t} {← canon b}"
    | .forallE _ t b bi => do pure s!"pi {repr bi} {← canon t} {← canon b}"
    | .letE _ t v b _ => do pure s!"let {← canon t} {← canon v} {← canon b}"
    | .proj s i b => do pure s!"proj {s} {i} {← canon b}"
  let s ← get
  let i := s.lines.size
  set ({ ids := s.ids.insert e i, lines := s.lines.push line } : CanonState)
  return i

def canonString (ty : Expr) (val : Option Expr) : String :=
  let act : StateM CanonState (Nat × Option Nat) := do
    let t ← canon ty
    let v ← match val with | some v => some <$> canon v | none => pure none
    return (t, v)
  let ((t, v), s) := act.run {}
  let root := match v with | some v => s!"root {t} {v}" | none => s!"root {t}"
  "\n".intercalate (s.lines.push root).toList

/-- Fingerprint data of a constant with its proofs erased, and the constants it uses. -/
def constPrint (ci : ConstantInfo) : MetaM (String × String × Array Name) := do
  let ty ← erase ci.type
  let mut used := ty.getUsedConstants
  let mut vh : UInt64 := 0
  let mut val : Option Expr := none
  match ci with
  | .defnInfo d =>
    let v ← erase d.value
    vh := (deepHash v).run' {}
    val := some v
    used := used ++ v.getUsedConstants
  | .inductInfo i => used := used ++ i.ctors.toArray
  | .ctorInfo c => used := used.push c.induct
  | _ => pure ()
  let lvls := " ".intercalate (ci.levelParams.map toString)
  let c := s!"levels {lvls}\n" ++ canonString ty val
  return (hex ((deepHash ty).run' {}) ++ hex vh, c, used)

/-! ## Pretty-printing with navigation -/

/-! ### The identities of printed sub-terms

The delaborator tags each piece of the printed text with a position. Two kinds of tag need
correcting before a position can name one sub-term (#457):

* a binder's name (`x` in `∀ x, …`, `∃ (s : T), …`, `fun z => …`) is tagged at one of the extra
  positions the delaborator keeps for what is not a sub-term, whose printed form looks like an
  ordinary position (`/0`) and can be another sub-term's. The binder is found instead, from a
  sub-term inside its scope, and the name gets the binder's identity followed by `.name`;
* an application printed with notation (`x = y`, `a + b`, `∃ x, p`, `↑n`) is tagged with its
  head's position (`Eq` at `…/0/0/0`), since the notation replaces the application's own tag.
  It is tagged at the application instead: the outermost application on the way to its head
  that has no tag of its own. -/

/-- Whether a position is one of the delaborator's extra positions (`SubExpr.nextExtraPos`),
which no sub-term has: its leading base-4 digit is 2 or 3, where every sub-term's is 1. -/
def extraPos (p : SubExpr.Pos) : Bool := Id.run do
  let mut n := p.asNat
  while n ≥ 4 do n := n / 4
  return n ≥ 2

/-- Every tag of printed code, with its position and information, in printing order. -/
partial def codeTags (t : Widget.CodeWithInfos) (acc : Array (SubExpr.Pos × Elab.Info) := #[]) :
    Array (SubExpr.Pos × Elab.Info) :=
  match t with
  | .text _ => acc
  | .append xs => xs.foldl (fun a x => codeTags x a) acc
  | .tag info sub => codeTags sub (acc.push (info.subexprPos, info.info.val.info))

/-- The positions of the binders (`∀`, `fun`, `let`) on the way from the root of `e` to its
sub-term at `p`, outermost first, and for each step whether it went from an application to its
function. -/
def pathOf (e : Expr) (p : SubExpr.Pos) : Array SubExpr.Pos × Array Bool := Id.run do
  let mut cur := e
  let mut pos := SubExpr.Pos.root
  let mut binders : Array SubExpr.Pos := #[]
  let mut fns : Array Bool := #[]
  for c in p.toArray do
    cur := cur.consumeMData
    let next : Option Expr := match cur, c with
      | .app f _, 0 => some f
      | .app _ a, 1 => some a
      | .lam _ t _ _, 0 | .forallE _ t _ _, 0 | .letE _ t _ _ _, 0 => some t
      | .lam _ _ b _, 1 | .forallE _ _ b _, 1 | .letE _ _ b _ _, 2 => some b
      | .letE _ _ v _ _, 1 => some v
      | .proj _ _ b, 0 => some b
      | _, _ => none
    let some n := next | break
    match cur, c with
    | .lam .., 1 | .forallE .., 1 | .letE .., 2 => binders := binders.push pos
    | _, _ => pure ()
    fns := fns.push (cur.isApp && c == 0)
    cur := n
    pos := pos.push c
  return (binders, fns)

/-- How the tags of one printed expression `e` are re-placed: the binder of each variable the
delaborator introduced (`binderOf`, by its free variable, relative to `e`), and the positions
that carry a tag (`tagged`). -/
structure TagFix where
  e : Expr
  binderOf : Array (FVarId × SubExpr.Pos) := #[]
  tagged : Std.HashSet Nat := {}

/-- The tags of `code` (the printed `e`) re-placed as `TagFix` says. A variable's binder is read
from a tag inside its scope: the variables the delaborator introduced there (those not in
`base`, the context it printed in) are the binders on the way to that tag's position, in order. -/
def tagFix (e : Expr) (code : Widget.CodeWithInfos) (base : LocalContext) : TagFix := Id.run do
  let tags := codeTags code
  let mut tagged : Std.HashSet Nat := {}
  for (p, _) in tags do
    unless extraPos p do tagged := tagged.insert p.asNat
  let mut binderOf : Array (FVarId × SubExpr.Pos) := #[]
  for (p, info) in tags do
    let .ofTermInfo ti := info | continue
    let .fvar x := ti.expr | continue
    unless extraPos p && !base.contains x && !(binderOf.any (·.1 == x)) do continue
    -- A tag inside the scope of `x`, at a position of a sub-term.
    let inScope := tags.find? fun (q, i) => !extraPos q && match i with
      | .ofTermInfo t => t.lctx.contains x
      | _ => false
    let some (q, .ofTermInfo t) := inScope | continue
    let introduced := t.lctx.foldl (init := #[]) fun (acc : Array FVarId) d =>
      if base.contains d.fvarId then acc else acc.push d.fvarId
    let some k := introduced.findIdx? (· == x) | continue
    let (binders, _) := pathOf e q
    if h : k < binders.size then binderOf := binderOf.push (x, binders[k])
  return { e, binderOf, tagged }

/-- Whether printed code is more than the name of the constant `c` it is tagged with: notation
for an application of `c` (it holds other tags, or other text). -/
partial def notationOf (c : Name) (t : Widget.CodeWithInfos) : Bool :=
  let rec text : Widget.CodeWithInfos → String
    | .text s => s
    | .append xs => xs.foldl (fun a x => a ++ text x) ""
    | .tag _ sub => text sub
  let rec tagged : Widget.CodeWithInfos → Bool
    | .text _ => false
    | .append xs => xs.any tagged
    | .tag .. => true
  -- The printed name, without surrounding spaces or a leading `@` (as `List Char`: `String.trim`
  -- and `String.drop` differ between Lean versions).
  let cs := ((text t).toList.dropWhile Char.isWhitespace).reverse.dropWhile Char.isWhitespace
  let cs := match cs.reverse with | '@' :: r => r | r => r
  let s := cs.foldl String.push ""
  let full := c.toString
  tagged t || !(s == full || full.endsWith ("." ++ s))

/-- The position of the application whose notation is tagged at its head's position `p`: the
outermost application on the way to the head, among those (and their partial applications)
that have no tag of their own; none when there is none. -/
def notationPos (fix : TagFix) (p : SubExpr.Pos) : Option SubExpr.Pos := Id.run do
  let (_, fns) := pathOf fix.e p
  let mut q := p
  let mut best : Option SubExpr.Pos := none
  let mut i := fns.size
  while i > 0 && fns[i - 1]! do
    q := q.tail
    if !fix.tagged.contains q.asNat then best := some q
    i := i - 1
  return best

/-- Flatten tagged code into segments; a segment carries the constant it names (`ref`) or, for an
occurrence of a variable, the identity of that occurrence (`at`) and, when the variable is one of
the statement's own (`vars`), its number (`var`), when the innermost subexpression around it is
one. A variable thus has one number, shared by all its occurrences, and each occurrence an
identity of its own; a binder's name has the identity of its binder followed by `.name`
(`binder`, the binder's identity). Each tagged subexpression is also recorded as the range of
segments it covers (`terms`, in printing order, an outer one before those inside it), so that
the reader can select a whole sub-term, with its position in the whole proposition (`root`, the
position of the printed expression, extended by the tag's own position, re-placed as `TagFix`
says): the identity of a sub-term, which depends on the proposition only, not on how it is
printed or split. An expression that is not part of the proposition (a defining equation) has a
prefix (`pfx`, the equation theorem's name) before its positions. -/
partial def segments (vars : Array FVarId) (root : SubExpr.Pos) (pfx : String) (fix : TagFix)
    (t : Widget.CodeWithInfos) (ref : List (String × Json)) (acc : Array Json)
    (terms : Array (Nat × Nat × String)) (parent : Option SubExpr.Pos := none) :
    Array Json × Array (Nat × Nat × String) :=
  match t with
  | Widget.TaggedText.text s => (acc.push (Json.mkObj (("t", Json.str s) :: ref)), terms)
  | Widget.TaggedText.append xs =>
    xs.foldl (fun (a, ts) x => segments vars root pfx fix x ref a ts parent) (acc, terms)
  | Widget.TaggedText.tag info sub =>
    let p := info.subexprPos
    let ident := fun (q : SubExpr.Pos) => pfx ++ toString (root.append q)
    if extraPos p then
      -- Not a sub-term: a binder's name, or a field's name in a structure instance.
      let r := match info.info.val.info with
        | .ofTermInfo ti => match ti.expr with
          | .fvar fv => match fix.binderOf.find? (·.1 == fv) with
            | some (_, b) => [("at", Json.str (ident b ++ ".name")), ("binder", Json.str (ident b))]
            | none => []
          | _ => []
        | _ => []
      segments vars root pfx fix sub r acc terms parent
    else
    let q := match info.info.val.info with
      | .ofTermInfo ti => match ti.expr with
        | .const c _ =>
          if parent != some p && notationOf c sub then (notationPos fix p).getD p else p
        | _ => p
      | _ => p
    let id := ident q
    let r := match info.info.val.info with
      | .ofTermInfo ti => match ti.expr with
        | .const n _ => [("ref", Json.str n.toString)]
        | .fvar fv => match vars.findIdx? (· == fv) with
          | some i => [("var", toJson i), ("at", Json.str id)]
          | none => [("at", Json.str id)]
        | _ => []
      | _ => []
    let start := acc.size
    let slot := terms.size
    let (acc', terms') := segments vars root pfx fix sub r acc (terms.push (start, start, id)) (some p)
    (acc', terms'.set! slot (start, acc'.size, id))

/-- The sub-terms worth selecting: those covering two segments or more, each range once (the
outermost tag of a range keeps it), and none for a very large term. -/
def termsJson (terms : Array (Nat × Nat × String)) : Json := Id.run do
  let mut out : Array Json := #[]
  let mut seen : Array (Nat × Nat) := #[]
  for (a, b, id) in terms do
    if b - a ≥ 2 && !seen.contains (a, b) then
      seen := seen.push (a, b)
      out := out.push (Json.mkObj [("from", toJson a), ("to", toJson b), ("id", Json.str id)])
  return Json.arr (if out.size > 3000 then #[] else out)

/-! ### Instance arguments a reader must see

An application is printed without its instance arguments (`[MeasurableSpace α]`), which a reader
takes to be those instance resolution finds where the application stands. In the statement of a
specification or a link (its exact text, its binders' types, its leaves, its conclusion, its
hypotheses' trees and the sub-terms of its totalisation warnings), one that may not be is
printed (#515): its application is printed with `@`, its explicit arguments, the instance
arguments to show and `_` for its other implicit arguments (`@StronglyMeasurable _ _ _ m f`). An
instance argument is left out when resolution in its context finds it (up to unfolding
instances), and finds no other one when a local instance it uses is left out: with two σ-algebras
`mΩ` and `m` on `Ω` in scope, resolution finds `m`, the later one, but a reader cannot tell which
is meant, so `m` is printed. One of a class Lean finds `Subsingleton` on (`Decidable p`) is left
out too: any two of its instances are equal, so which one is used does not change what the
statement says. An argument built from instances alone, none of which has a competitor (another
local instance of the same class, or of one it extends or that extends it, about a common
argument), is what resolution finds, and is left out without running it. An argument whose
check fails, or that comes after the most checks of one expression, is printed; when the walk
itself fails, every implicit argument of the expression is. The statement is walked once, each
sub-term in the scope of the binders around it, and its parts are printed with what the walk
found; what else the probe prints (a definition's value and equations, an expansion, the
properties a type carries) keeps Lean's printing. Display only: fingerprints read the
expression, not its printing. -/

/-- An application whose instance arguments are not all left out: its position, its number of
arguments, the instance arguments to print and the implicit arguments to print as `_`. -/
structure ShownApp where
  pos : SubExpr.Pos
  args : Nat
  shown : Array Nat
  hidden : Array Nat
  deriving Inhabited

/-- The applications of an expression with instance arguments to print, by position in the
expression; `failed` when the walk failed. -/
structure Shown where
  apps : Array ShownApp := #[]
  failed : Bool := false
  deriving Inhabited

/-- At most this many nodes of one expression are walked, and this many instance arguments
checked; the arguments after the last check are printed. -/
def maxShownNodes : Nat := 50000
def maxShownChecks : Nat := 2000

structure ShownWalk where
  out : IO.Ref (Array ShownApp)
  nodes : IO.Ref Nat
  checks : IO.Ref Nat
  /-- Each check, by the local instances it was made with, the class and the argument. -/
  cache : IO.Ref (Std.HashMap (Array Expr × Expr × Expr) Bool)
  /-- Each class with the classes it extends, itself included. -/
  ancestors : IO.Ref (Std.HashMap Name NameSet)
  /-- The local instances of each context, by its local instances: each with its class and the
  arguments of its type. -/
  locals : IO.Ref (Std.HashMap (Array Expr) (Array (Expr × Name × Array Expr)))
  /-- Each instance term met, by the local instances of its context: `plainInstance`. -/
  plain : IO.Ref (Std.HashMap (Array Expr × Expr) Bool)

/-- The classes `c` extends, itself included, transitively. -/
partial def classAncestors (env : Environment) (c : Name) (acc : NameSet := {}) : NameSet :=
  if acc.contains c then acc
  else if !isStructure env c then acc.insert c
  else (getStructureParentInfo env c).foldl (fun a p => classAncestors env p.structName a)
    (acc.insert c)

def ShownWalk.ancestorsOf (w : ShownWalk) (c : Name) : MetaM NameSet := do
  if let some a := (← w.ancestors.get)[c]? then return a
  let a := classAncestors (← getEnv) c
  w.ancestors.modify (·.insert c a)
  return a

/-- The local instances of the current context, each with its class and the arguments of its
type. -/
def ShownWalk.localInfo (w : ShownWalk) : MetaM (Array (Expr × Name × Array Expr)) := do
  let lis ← getLocalInstances
  let key := lis.map (·.fvar)
  if let some l := (← w.locals.get)[key]? then return l
  let mut l := #[]
  for li in lis do
    let ty ← instantiateMVars (← inferType li.fvar)
    l := l.push (li.fvar, li.className, ty.getAppArgs)
  w.locals.modify (·.insert key l)
  return l

/-- Whether a local instance other than those `inst` is built from competes with `inst` (of class
`c`, type `ty`): one of the same class, or of one it extends or that extends it, whose type has an
argument in common with `ty`. Resolution may then find either. -/
def competed (w : ShownWalk) (inst : Expr) (c : Name) (ty : Expr) : MetaM Bool := do
  let args := ty.getAppArgs
  for (x, xc, xargs) in ← w.localInfo do
    if inst.containsFVar x.fvarId! then continue
    unless xargs.any args.contains do continue
    if (← w.ancestorsOf c).contains xc || (← w.ancestorsOf xc).contains c then return true
  return false

/-- Whether `a`, an instance of the class `ty`, is built from instances alone (a local instance,
a global one applied to arguments whose instance arguments are built so too, a parent of one, or
a class's constructor applied to such instances), none of which has a competitor (`competed`): it
is then what resolution finds. -/
partial def plainInstance (w : ShownWalk) (a ty : Expr) : MetaM Bool := do
  let a := a.consumeMData
  let key := ((← getLocalInstances).map (·.fvar), a)
  if let some b := (← w.plain.get)[key]? then return b
  let b ← go a
  w.plain.modify (·.insert key b)
  return b
where
  go (a : Expr) : MetaM Bool := do
    let some c ← (match ty.getAppFn.constName? with
      | some c => pure (some c)
      | none => return (← whnfR ty).getAppFn.constName?) | return false
    if ← competed w a c ty then return false
    let env ← getEnv
    match a.getAppFn.consumeMData with
    -- A local instance itself. Applied to arguments (a family `F : ℕ → MeasurableSpace Ω` at
    -- `i`), it is what resolution finds only if resolution finds those arguments too, which
    -- `instanceFound` decides.
    | .fvar _ => return a.getAppNumArgs == 0
        && (← getLocalInstances).any (·.fvar == a.getAppFn.consumeMData)
    | .proj _ _ b => return a.getAppNumArgs == 0 && (← plainInstance w b (← inferType b))
    | .const n _ =>
      -- A constructor of a class takes its parents and fields explicitly: each must be an
      -- instance built so too, or a type.
      let ctor := match env.find? n with
        | some (.ctorInfo ci) => isClass env ci.induct
        | _ => false
      -- A class's projection to a parent is an instance whether or not it is registered as one.
      let parent := (env.getProjectionFnInfo? n).any (·.fromClass)
      unless ctor || parent || isInstanceCore env n do return false
      let mut fty ← inferType a.getAppFn
      for arg in a.getAppArgs do
        unless fty.isForall do fty ← whnf fty
        let .forallE _ d b bi := fty | return false
        if bi.isInstImplicit || (ctor && bi.isExplicit) then
          unless (← isClass? d).isSome && (← plainInstance w arg d) do return false
        fty := b.instantiate1 arg
      return true
    | _ => return false

/-- Whether instance resolution, in the current context, finds `a` for the class `ty` (up to
unfolding instances), and finds no other instance when one of the local instances it uses is
left out. -/
def instanceResolved (a ty : Expr) : MetaM Bool := do
  let some r ← synthInstance? ty | return false
  unless ← withTransparency .instances (isDefEq r a) do return false
  for li in ← getLocalInstances do
    unless r.containsFVar li.fvar.fvarId! do continue
    let other ← withTheReader Meta.Context (fun ctx => { ctx with
        localInstances := ctx.localInstances.filter (·.fvar != li.fvar) }) (synthInstance? ty)
    if let some r' := other then
      unless ← withTransparency .instances (isDefEq r' a) do return false
  return true

/-- Whether the instance argument `a` of the class `ty` may be left out: resolution finds it
(`instanceResolved`), or Lean finds `Subsingleton` on the class, so that every instance of it
is `a`. -/
def instanceFound (a ty : Expr) : MetaM Bool := do
  if ← instanceResolved a ty then return true
  return (← synthInstance? (← mkAppM ``Subsingleton #[ty])).isSome

/-- Whether the instance argument `a` (of class `ty`) may be left out: `instanceFound`, false
when the check fails or no check is left. -/
def instanceLeftOut (w : ShownWalk) (a ty : Expr) : MetaM Bool := do
  let key := ((← getLocalInstances).map (·.fvar), ty, a)
  if let some b := (← w.cache.get)[key]? then return b
  if (← w.checks.get) ≥ maxShownChecks then return false
  w.checks.modify (· + 1)
  let b ← tryCatchRuntimeEx (withCurrHeartbeats do
      if ← plainInstance w a ty then return true
      instanceFound a ty) fun _ => pure false
  w.cache.modify (·.insert key b)
  return b

/-- The instance arguments of `f` applied to `args` to print, and its other implicit arguments. -/
def instancesShown (w : ShownWalk) (f : Expr) (args : Array Expr) : MetaM (Array Nat × Array Nat) := do
  let mut ty ← inferType f
  let mut shown := #[]
  let mut implicit := #[]
  for h : i in [0:args.size] do
    unless ty.isForall do ty ← whnf ty
    let .forallE _ d b bi := ty | break
    if bi.isInstImplicit then
      if ← instanceLeftOut w args[i] d then implicit := implicit.push i
      else shown := shown.push i
    else if !bi.isExplicit then implicit := implicit.push i
    ty := b.instantiate1 args[i]
  return (shown, implicit)

/-- Walk `e`, at position `pos`, recording the applications with instance arguments to print. -/
partial def shownVisit (w : ShownWalk) (e : Expr) (pos : SubExpr.Pos) : MetaM Unit := do
  if (← w.nodes.get) == 0 then return
  w.nodes.modify (· - 1)
  match e with
  | .forallE n t b bi | .lam n t b bi =>
    shownVisit w t pos.pushBindingDomain
    withLocalDecl n bi t fun x => shownVisit w (b.instantiate1 x) pos.pushBindingBody
  | .letE n t v b _ =>
    shownVisit w t pos.pushLetVarType
    shownVisit w v pos.pushLetValue
    withLetDecl n t v fun x => shownVisit w (b.instantiate1 x) pos.pushLetBody
  | .mdata _ b => shownVisit w b pos
  | .proj _ _ b => shownVisit w b pos.pushProj
  | .app .. =>
    let f := e.getAppFn
    let args := e.getAppArgs
    shownVisit w f (pos.pushNaryFn args.size)
    for h : i in [0:args.size] do
      shownVisit w args[i] (pos.pushNaryArg args.size i)
    let (shown, hidden) ← try instancesShown w f args catch _ => pure (#[], #[])
    unless shown.isEmpty do
      w.out.modify (·.push { pos, args := args.size, shown, hidden })
  | _ => pure ()

/-- The instance arguments of `e` a reader must see (`Shown`), in the current context. -/
def instancesToShow (e : Expr) : MetaM Shown := do
  let w : ShownWalk := { out := ← IO.mkRef #[], nodes := ← IO.mkRef maxShownNodes,
                         checks := ← IO.mkRef 0, cache := ← IO.mkRef {},
                         ancestors := ← IO.mkRef {}, locals := ← IO.mkRef {},
                         plain := ← IO.mkRef {} }
  let ok ← tryCatchRuntimeEx (withCurrHeartbeats do shownVisit w e .root; return true)
    fun _ => pure false
  return { apps := ← w.out.get, failed := !ok }

/-- The options that print the instance arguments `s` says: an application with some is printed
explicitly, at each of its partial applications that holds one (a delaborator may print a part of
an application), and its other implicit arguments are `_`. -/
def Shown.options (s : Shown) : PrettyPrinter.Delaborator.OptionsPerPos := Id.run do
  let mut o : PrettyPrinter.Delaborator.OptionsPerPos := {}
  for a in s.apps do
    let first := a.shown.foldl min a.args
    let mut p := a.pos
    for _ in [0:a.args - first] do
      o := o.insertAt p `pp.explicit (.ofBool true)
      p := p.pushAppFn
    for i in a.hidden do
      o := o.insertAt (a.pos.pushNaryArg a.args i) `pp.analysis.hole (.ofBool true)
  return o

/-- The part of `s` inside the sub-term at `p`, by positions in that sub-term. -/
def Shown.under (s : Shown) (p : SubExpr.Pos) : Shown := Id.run do
  let base := p.toArray
  let mut apps := #[]
  for a in s.apps do
    let q := a.pos.toArray
    if q.size ≥ base.size && q.extract 0 base.size == base then
      apps := apps.push { a with pos := SubExpr.Pos.ofArray (q.extract base.size q.size) }
  return { apps, failed := s.failed }

/-- `s` with its positions in an expression standing at `root`. -/
def Shown.at (s : Shown) (root : SubExpr.Pos) : Shown :=
  { s with apps := s.apps.map fun a => { a with pos := root.append a.pos } }

/-- The instance arguments to print of the sub-term at `p` of a statement whose own are `whole`
(none for an expression that is not part of a statement). -/
def Shown.part (whole : Option Shown) (p : SubExpr.Pos) : Option Shown :=
  whole.map (·.under p)

/-- The delaborator that prints the instance arguments `s` says. -/
def Shown.delab (s : Shown) : PrettyPrinter.Delaborator.Delab :=
  withTheReader PrettyPrinter.Delaborator.Context
    (fun c => { c with optionsPerPos := s.options }) PrettyPrinter.Delaborator.delab

/-- Runs `x` with every implicit argument printed when the walk of `s` failed. -/
def Shown.fallback (s : Shown) (x : MetaM α) : MetaM α :=
  if s.failed then withOptions (·.setBool `pp.explicit true) x else x

/-- `e` printed as text, with the instance arguments `s` says. -/
def ppShown (e : Expr) (s : Shown) : MetaM Format :=
  s.fallback do
    if s.apps.isEmpty then ppExpr e
    else return (← PrettyPrinter.ppExprWithInfos e s.options).fmt

/-- `e` printed as tagged code, with the instance arguments `s` says. -/
def ppShownTagged (e : Expr) (s : Shown) : MetaM Widget.CodeWithInfos :=
  s.fallback do
    if s.apps.isEmpty then Widget.ppExprTagged e
    else Widget.ppExprTagged e s.delab

/-- The fields of a pretty-printed expression with navigable constants and binders; plain text
if tagging fails, and a marker if printing fails, so that one large term cannot stop the probe.
`root` is the position of `e` in the whole proposition (`id`), after the prefix `pfx`. The
instance arguments `shown` says are printed (those of a statement, `instancesToShow`). -/
def ppFields (e : Expr) (vars : Array FVarId := #[]) (root : SubExpr.Pos := .root)
    (pfx : String := "") (shown : Option Shown := none) : MetaM (List (String × Json)) := do
  let s := shown.getD {}
  try
    -- The type of a bound variable is printed (`pp.funBinderTypes`): `∃ Φ : T, …` says what Φ
    -- is. The head of every application is tagged too (`pp.tagAppFns`), so that the function a
    -- term applies is a constant the reader can name. The text and the tagged code are printed
    -- with the same options.
    let typed := fun (o : Options) => o.setBool `pp.funBinderTypes true
    let code ← withOptions (fun o => (typed o).setBool `pp.tagAppFns true) (ppShownTagged e s)
    let text := toString (← withOptions typed (ppShown e s))
    let (segs, terms) := segments vars root pfx (tagFix e code (← getLCtx)) code [] #[] #[]
    return [("text", Json.str text), ("segments", Json.arr segs), ("terms", termsJson terms),
      ("id", Json.str (pfx ++ toString root))]
  catch _ =>
    try
      return [("text", Json.str (toString (← ppShown e s)))]
    catch err =>
      return [("text", Json.str "(not printable)"),
        ("error", Json.str (toString (← err.toMessageData.toString)))]

def ppJson (e : Expr) (vars : Array FVarId := #[]) (root : SubExpr.Pos := .root)
    (pfx : String := "") : MetaM Json :=
  return Json.mkObj (← ppFields e vars root pfx)

/-- How a binder is written: `(x : T)`, `{x : T}`, `⦃x : T⦄` or `[T]`. -/
def binderStr : BinderInfo → String
  | .default => "explicit" | .implicit => "implicit"
  | .strictImplicit => "strict-implicit" | .instImplicit => "instance"

/-- A binder's name as the reader shows it: without macro scopes, or `_` when it has none. -/
def binderName (n : Name) : String :=
  let m := n.eraseMacroScopes
  if m.isAnonymous then "_" else m.toString

def isExistsApp (e : Expr) : Option (Name × Expr) :=
  if e.isAppOfArity ``Exists 2 then
    match e.appArg! with
    | .lam n _ _ _ => some (n, e.appArg!)
    | _ => none
  else none

/-- Whether a name is one a reader looks for: not generated by the compiler or elaborator. A
private declaration (`_private.Shape.M.0.Shape.secret`) is judged by the name its author wrote
(`Shape.secret`, `privateToUserName`): it is the author's like any other, and what Lean generates
for it (`Shape.secret.match_1`) is not. -/
def userFacing (n : Name) : Bool :=
  let u := privateToUserName n
  !u.isInternal && !(u.components.any fun c =>
    let s := c.toString
    s.startsWith "_" || s.startsWith "match_" || s.startsWith "proof_" || s == "eq_def"
      || s.startsWith "eq_" && (s.drop 3).all Char.isDigit)

/-- At most this many equations of one definition are exported, and compared with an application
of it; the record says how many more there are. The engine lists the first 64 in the
declaration's record and stores the others in pages of their own (`manifest.split_expansions`). -/
def maxEquations : Nat := 1024

/-! ## A printed expression read as mathematics

For the readable statement (#70), each printed expression of a statement (a binder's type, a
leaf of its tree, a property an object's type carries, an argument or body of a definition
expanded at an application, a definition's parameters and body) also carries `math`: the
elaborated expression as a tree of the notions it is made of. Each node stands at the identity of
the sub-term it renders (`id`, as `terms` name sub-terms), so that what the reader shows as
mathematics is the Lean expression it came from. A node says what Lean elaborated, never more:
a connective or quantifier; a relation or operation with the type it is taken in (`in`); a
number; a variable of the statement (`var`, by number) or one bound inside the expression
(`bound`, by its binder's identity); an application of a named function or predicate (`apply`);
a field of an object; a coercion with the types it goes between; a type (the number systems,
function, product and sub-types, `Fin n`, sets, Euclidean spaces, `Lp` spaces, linear maps and
isometries with their scalars, measures); and the measure-theoretic notions (almost everywhere,
equality almost everywhere, product measures, volume, integrals, a representative of an a.e.
class, σ-algebras, measure spaces, σ-finite, finite and probability measures). A constant with
notation of its own that is not recognised here stays exact Lean (`lean`, with its text), and so
does anything else not recognised. An application with instance arguments a reader must see
(`instancesToShow`) is an application of a named function or predicate with those arguments
(`instances`), or exact Lean that prints them when it has notation of its own: it is never read
as the notion it states with the instances resolution finds. Names are matched by value, so the
probe needs no import of the library that declares them. The reader writes the words; this says
what is there. Display only. -/

/-- At most this many nodes of one printed expression are read as mathematics; the rest of it
stays exact Lean. -/
def maxMathNodes : Nat := 2000

/-- What the reading of one expression carries: the statement's variables (`vars`, numbered as
in `segments`), the variables bound inside the expression with the identity of their binder,
the prefix of its identities, whether its nodes are sub-terms of the expression (`anchored`; a
type Lean infers, such as the target of a coercion, is not), the nodes it may still read and the
instance arguments to print (`shown`, by the positions the nodes stand at, and `shownAt`, the
indices of those arguments at each). -/
structure MathCtx where
  vars : Array FVarId
  bound : Array (FVarId × String) := #[]
  pfx : String
  anchored : Bool := true
  budget : IO.Ref Nat
  shown : Shown := {}
  shownAt : Std.HashMap Nat (Array Nat) := {}

/-- `c` printing the instance arguments `s` says (by the positions the nodes stand at). -/
def MathCtx.showing (c : MathCtx) (s : Shown) : MathCtx :=
  { c with shown := s, shownAt := s.apps.foldl (fun m a => m.insert a.pos.asNat a.shown) {} }

/-- Whether the application at `p` has instance arguments to print. -/
def MathCtx.showsAt (c : MathCtx) (p : SubExpr.Pos) : Bool :=
  c.shown.failed || c.shownAt.contains p.asNat

/-- A node of kind `k` at the identity `id`, with its fields. -/
def MathCtx.node (c : MathCtx) (k id : String) (fs : List (String × Json)) : Json :=
  Json.mkObj ([("k", Json.str k)] ++ (if c.anchored then [("id", Json.str id)] else []) ++ fs)

/-- The types named by a word. -/
def mathTypes : List (Name × String) :=
  [(`Nat, "nat"), (`Int, "int"), (`Rat, "rat"), (`Real, "real"), (`Complex, "complex"),
   (`NNReal, "nnreal"), (`ENNReal, "ennreal"), (`EReal, "ereal"), (`Bool, "bool")]

/-- Relations, by the constant that states them: the type they are taken in is the first
argument, the related terms are the explicit ones. -/
def mathRelations : List (Name × String) :=
  [(`Eq, "eq"), (`Ne, "ne"), (`HEq, "heq"), (`LE.le, "le"), (`LT.lt, "lt"), (`GE.ge, "ge"),
   (`GT.gt, "gt"), (`HasSubset.Subset, "subset"), (`HasSSubset.SSubset, "ssubset"),
   (`Dvd.dvd, "dvd")]

/-- Operations, by their constant: the operands are the explicit arguments; the type they are
taken in is the first argument, or the type of the value for a heterogeneous one
(`HAdd.hAdd α β γ`). -/
def mathOperations : List (Name × String) :=
  [(`HAdd.hAdd, "add"), (`HSub.hSub, "sub"), (`HMul.hMul, "mul"), (`HDiv.hDiv, "div"),
   (`HMod.hMod, "mod"), (`HPow.hPow, "pow"), (`HSMul.hSMul, "smul"), (`Neg.neg, "neg"),
   (`Inv.inv, "inv"), (`abs, "abs"), (`Norm.norm, "norm"), (`Max.max, "max"),
   (`Min.min, "min"), (`Sup.sup, "sup"), (`Inf.inf, "inf"), (`Union.union, "union"),
   (`Inter.inter, "inter"), (`SDiff.sdiff, "sdiff"), (`HasCompl.compl, "compl"), (`Compl.compl, "compl"),
   (`SProd.sprod, "set_prod"), (`Nat.succ, "succ"), (`Finset.card, "card")]

/-- Types and predicates of measure theory, linear algebra and sets read by their explicit
arguments, each with the names of those arguments in order. -/
def mathShapes : List (Name × String × List String) :=
  [(`EuclideanSpace, "euclidean", ["field", "index"]),
   (`MeasureTheory.Lp, "lp", ["codomain", "exponent", "measure"]),
   (`MeasureTheory.Measure, "measure_type", ["space"]),
   (`MeasureTheory.Measure.prod, "prod_measure", ["left", "right"]),
   (`MeasurableSpace, "sigma_algebra", ["space"]),
   (`MeasureTheory.MeasureSpace, "measure_space", ["space"]),
   (`MeasureTheory.SigmaFinite, "sigma_finite", ["measure"]),
   (`MeasureTheory.IsFiniteMeasure, "finite_measure", ["measure"]),
   (`MeasureTheory.IsProbabilityMeasure, "probability_measure", ["measure"]),
   (`MeasureTheory.MemLp, "memlp", ["fn", "exponent", "measure"]),
   (`MeasureTheory.Memℒp, "memlp", ["fn", "exponent", "measure"]),
   (`MeasureTheory.Integrable, "integrable", ["fn", "measure"]),
   (`Set.Icc, "interval", ["lo", "hi"]), (`Set.Ico, "interval", ["lo", "hi"]),
   (`Set.Ioc, "interval", ["lo", "hi"]), (`Set.Ioo, "interval", ["lo", "hi"]),
   (`Set.Ici, "interval", ["lo"]), (`Set.Ioi, "interval", ["lo"]),
   (`Set.Iic, "interval", ["hi"]), (`Set.Iio, "interval", ["hi"]),
   (`Singleton.singleton, "singleton", ["of"]), (`Finset.range, "range", ["n"]),
   (`Fin, "fin", ["n"]), (`Set, "set_type", ["of"]), (`Finset, "finset_type", ["of"]),
   (`Prod, "prod_type", ["left", "right"])]

/-- Linear maps between two spaces, read by their semilinear map (`RingHom.id 𝕜` gives the scalars
`𝕜`) and their two spaces: `E ≃ₗᵢ[𝕜] F` and the like. -/
def mathMaps : List (Name × String) :=
  [(`LinearIsometryEquiv, "isometry_equiv"), (`LinearIsometry, "isometry"),
   (`ContinuousLinearMap, "continuous_linear_map"), (`ContinuousLinearEquiv, "continuous_linear_equiv"),
   (`LinearMap, "linear_map"), (`LinearEquiv, "linear_equiv")]

/-- Binders whose predicate is a function: the constant, the word, the index of the predicate
among the explicit arguments, and the names of the other explicit arguments. -/
def mathBinders : List (Name × String × Nat × List String) :=
  [(`setOf, "set_of", 0, []), (`Finset.sum, "sum", 1, ["over"]),
   (`Finset.prod, "product", 1, ["over"]), (`MeasureTheory.integral, "integral", 1, ["measure"]),
   (`MeasureTheory.lintegral, "lintegral", 1, ["measure"])]

/-- The filter of "almost everywhere" for a measure (`MeasureTheory.ae μ`), with the measure and
its position; none when it has instance arguments to print. -/
def aeMeasure? (c : MathCtx) (f : Expr) (pos : SubExpr.Pos) : Option (Expr × SubExpr.Pos) :=
  if c.showsAt pos then none else
  let f := f.consumeMData
  let n := f.getAppNumArgs
  match f.getAppFn with
  | .const c _ =>
    if (c == `MeasureTheory.ae || c == `MeasureTheory.Measure.ae) && n ≥ 1 then
      some (f.getArg! (n - 1), pos.pushNaryArg n (n - 1))
    else none
  | _ => none

/-- The indices of the explicit arguments of an application of `f` to `n` arguments: those it
prints. Every argument when Lean cannot say. -/
def explicitArgs (f : Expr) (n : Nat) : MetaM (Array Nat) := do
  let flags ← try
      let info ← getFunInfoNArgs f n
      pure (info.paramInfo.map (·.binderInfo.isExplicit))
    catch _ => pure #[]
  return (List.range n).toArray.filter fun i => flags.getD i true

/-- Whether the constant `n` has notation of its own: an unexpander or a delaborator for its
applications. -/
def hasNotation (env : Environment) (n : Name) : Bool :=
  !(Lean.PrettyPrinter.Delaborator.appUnexpanderAttribute.getEntries env n).isEmpty ||
    !(Lean.PrettyPrinter.Delaborator.delabAttribute.getEntries env (`app ++ n)).isEmpty

/-- The position of the function of an application with `j` of its arguments removed. -/
def headPos : Nat → SubExpr.Pos → SubExpr.Pos
  | 0, p => p
  | j + 1, p => headPos j p.pushAppFn

/-- `s` with the parent projections around it removed (`s.toBase` is `s`), with its position and
the projections removed, outermost first: the printed `s.path` names `s`. A projection with
instance arguments to print stays. -/
partial def peelParents (c : MathCtx) (env : Environment) (s : Expr) (p : SubExpr.Pos) :
    Expr × SubExpr.Pos × Array String :=
  let s := s.consumeMData
  match s.getAppFn with
  | .const q _ =>
    match env.getProjectionFnInfo? q with
    | some info =>
      let k := s.getAppNumArgs
      if !info.fromClass && k == info.numParams + 1 && !c.showsAt p &&
          (getStructureParentInfo env q.getPrefix).any (·.projFn == q) then
        let (s', p', via) := peelParents c env (s.getArg! info.numParams) (p.pushNaryArg k info.numParams)
        (s', p', #[q.toString] ++ via)
      else (s, p, #[])
    | none => (s, p, #[])
  | _ => (s, p, #[])

/-- A sub-term (at `pos`) kept as exact Lean, with its text, which prints its instance
arguments as `c` says. -/
def exactMath (c : MathCtx) (e : Expr) (pos : SubExpr.Pos) (id : String) : MetaM Json := do
  let text ← try pure (toString (← ppShown e (c.shown.under pos))) catch _ => pure "(not printable)"
  return c.node "lean" id [("text", Json.str (if text.length > 2000 then prefixOf text 2000 ++ " …" else text))]

mutual

/-- The mathematics of `e`, standing at `pos`. -/
partial def mathOf (c : MathCtx) (e : Expr) (pos : SubExpr.Pos) : MetaM Json := do
  let id := c.pfx ++ toString pos
  let left ← c.budget.get
  -- Past the budget, the rest of the expression is read from its exact Lean (`cut`).
  if left == 0 then return c.node "lean" id [("cut", true)]
  c.budget.set (left - 1)
  match e with
  | .mdata _ b => mathOf c b pos
  | .fvar fv =>
    let nm := Json.str (binderName (← fv.getUserName))
    if let some i := c.vars.findIdx? (· == fv) then
      return c.node "var" id [("var", toJson i), ("name", nm)]
    if let some (_, b) := c.bound.find? (·.1 == fv) then
      return c.node "bound" id [("binder", Json.str b), ("name", nm)]
    return c.node "local" id [("name", nm)]
  | .sort l =>
    if l.isZero then return c.node "type" id [("name", "prop")]
    -- `Type u` is `Sort (u + 1)`: a universe of types, at level `u`.
    match l.dec with
    | some u => return c.node "universe" id [("level", Json.str (toString u))]
    | none => return c.node "sort" id [("level", Json.str (toString l))]
  | .lit (.natVal n) => return c.node "num" id [("value", Json.str (toString n))]
  | .lit (.strVal s) => return c.node "str" id [("value", Json.str s)]
  | .const n _ => constMath c e n #[] pos id
  | .app .. =>
    let f := e.getAppFn
    let args := e.getAppArgs
    if c.showsAt pos then return ← shownMath c e pos id
    match f.consumeMData with
    | .const n _ => constMath c e n args pos id
    | .fvar _ | .proj .. =>
      let fj ← mathOf c f (headPos args.size pos)
      let mut out := #[]
      for i in ← explicitArgs f args.size do
        out := out.push (← mathOf c args[i]! (pos.pushNaryArg args.size i))
      return c.node "app" id [("fn", fj), ("args", Json.arr out)]
    | _ => exactMath c e pos id
  | .forallE n t b bi =>
    if ← isProp e then
      if !b.hasLooseBVars && (← isProp t) then
        return c.node "implies" id [("args", Json.arr #[← mathOf c t pos.pushBindingDomain,
          ← mathOf c b pos.pushBindingBody])]
      return ← binderMath c "forall" n t b bi pos id []
    if !b.hasLooseBVars then
      return c.node "fun_type" id [("args", Json.arr #[← mathOf c t pos.pushBindingDomain,
        ← mathOf c b pos.pushBindingBody])]
    binderMath c "pi" n t b bi pos id []
  | .lam n t b bi => binderMath c "lambda" n t b bi pos id []
  | .proj s i b =>
    let env ← getEnv
    let field := ((getStructureFields env s)[i]?).map (·.toString) |>.getD (toString (i + 1))
    return c.node "field" id [("of", ← mathOf c b pos.pushProj), ("field", Json.str field),
      ("structure", Json.str s.toString)]
  | _ => exactMath c e pos id

/-- An application with instance arguments to print, at `pos`: of a named function or predicate
without notation of its own, its explicit arguments and those instance arguments (`instances`);
otherwise exact Lean, which prints them. -/
partial def shownMath (c : MathCtx) (e : Expr) (pos : SubExpr.Pos) (id : String) : MetaM Json := do
  let f := e.getAppFn
  let args := e.getAppArgs
  let some shown := c.shownAt[pos.asNat]? | exactMath c e pos id
  let .const n _ := f.consumeMData | exactMath c e pos id
  let env ← getEnv
  if hasNotation env n then return ← exactMath c e pos id
  let mut out := #[]
  for i in ← explicitArgs f args.size do
    out := out.push (← mathOf c args[i]! (pos.pushNaryArg args.size i))
  let mut insts := #[]
  for i in shown do
    insts := insts.push (← mathOf c args[i]! (pos.pushNaryArg args.size i))
  return c.node "apply" id [("name", Json.str n.toString), ("args", Json.arr out),
    ("instances", Json.arr insts), ("class", toJson (isClass env n))]

/-- A binder `n : t` over `b`, the binder at `pos` (a `∀`, or the `fun` of a "there is" or of a
predicate), as the node of kind `k` at `id`, with `fs`. Its variable is bound for `b`. -/
partial def binderMath (c : MathCtx) (k : String) (n : Name) (t b : Expr) (bi : BinderInfo)
    (pos : SubExpr.Pos) (id : String) (fs : List (String × Json)) : MetaM Json := do
  let bid := c.pfx ++ toString pos
  let tj ← mathOf c t pos.pushBindingDomain
  withLocalDecl n bi t fun x => do
    let bj ← mathOf { c with bound := c.bound.push (x.fvarId!, bid) } (b.instantiate1 x)
      pos.pushBindingBody
    return c.node k id (fs ++ [("binder", Json.str bid), ("name", Json.str (binderName n)),
      ("binder_info", Json.str (binderStr bi)), ("type", tj), ("body", bj)])

/-- A predicate `p` (at `pos`) as the binder of a node of kind `k`: its variable, type and body
when it is a `fun`, else the predicate itself (`pred`). -/
partial def predMath (c : MathCtx) (k : String) (p : Expr) (pos : SubExpr.Pos) (id : String)
    (fs : List (String × Json)) : MetaM Json := do
  match p.consumeMData with
  | .lam n t b bi => binderMath c k n t b bi pos id fs
  | _ => return c.node k id (fs ++ [("pred", ← mathOf c p pos)])

/-- The type of `x` read as mathematics, not anchored: it is not a sub-term of the expression. -/
partial def typeMath (c : MathCtx) (x : Expr) : MetaM Json := do
  try
    let t ← instantiateMVars (← inferType x)
    mathOf (({ c with anchored := false } : MathCtx).showing {}) t .root
  catch _ => return Json.null

/-- An application of the constant `n` to `args`. -/
partial def constMath (c : MathCtx) (e : Expr) (n : Name) (args : Array Expr) (pos : SubExpr.Pos)
    (id : String) : MetaM Json := do
  let env ← getEnv
  let k := args.size
  let arg := fun (i : Nat) => mathOf c args[i]! (pos.pushNaryArg k i)
  let expl ← explicitArgs e.getAppFn k
  -- The type an operation or relation is taken in: its first argument, when that is not one it
  -- prints (`Nat.succ n` has none).
  let carrier : MetaM (List (String × Json)) := do
    if k == 0 || expl.contains 0 then return []
    return [("in", ← mathOf c args[0]! (pos.pushNaryArg k 0))]
  -- The logic.
  if k == 0 && n == ``True then return c.node "true" id []
  if k == 0 && n == ``False then return c.node "false" id []
  if k == 2 && (n == ``And || n == ``Or || n == ``Iff) then
    let w := if n == ``And then "and" else if n == ``Or then "or" else "iff"
    return c.node w id [("args", Json.arr #[← arg 0, ← arg 1])]
  if k == 1 && n == ``Not then return c.node "not" id [("arg", ← arg 0)]
  if k == 2 && (n == ``Exists || n == `ExistsUnique) then
    if let .lam bn t b bi := args[1]!.consumeMData then
      return ← binderMath c (if n == ``Exists then "exists" else "exists_unique") bn t b bi
        (pos.pushNaryArg 2 1) id []
  -- Relations, with the type they are taken in.
  if let some (_, w) := mathRelations.find? (·.1 == n) then
    if expl.size == 2 then
      return c.node "rel" id ([("op", Json.str w), ("args", Json.arr #[← arg expl[0]!, ← arg expl[1]!])]
        ++ (← carrier))
  if n == `Membership.mem && k == 5 then
    -- The element is the argument of the element type (the order of the two changed in Lean).
    let elemFirst ← try isDefEq (← inferType args[3]!) args[0]! catch _ => pure false
    let (a, s) := if elemFirst then (3, 4) else (4, 3)
    return c.node "rel" id [("op", "mem"), ("args", Json.arr #[← arg a, ← arg s]),
      ("in", ← arg 0)]
  -- Almost everywhere, and other filters.
  if n == `Filter.EventuallyEq && k == 5 then
    match aeMeasure? c args[2]! (pos.pushNaryArg 5 2) with
    | some (μ, mp) =>
      return c.node "rel" id [("op", "ae_eq"), ("args", Json.arr #[← arg 3, ← arg 4]),
        ("measure", ← mathOf c μ mp)]
    | none =>
      return c.node "rel" id [("op", "eventually_eq"), ("args", Json.arr #[← arg 3, ← arg 4]),
        ("filter", ← arg 2)]
  if n == `Filter.Eventually && k == 3 then
    let (w, by_) ← match aeMeasure? c args[2]! (pos.pushNaryArg 3 2) with
      | some (μ, mp) => do pure ("ae", ("measure", ← mathOf c μ mp))
      | none => do pure ("eventually", ("filter", ← arg 2))
    return ← predMath c w args[1]! (pos.pushNaryArg 3 1) id [by_]
  if let some (μ, mp) := aeMeasure? c e pos then
    return c.node "ae_filter" id [("measure", ← mathOf c μ mp)]
  -- Numbers.
  if n == `OfNat.ofNat && k == 3 then
    if let .lit (.natVal v) := args[1]!.consumeMData then
      return c.node "num" id ([("value", Json.str (toString v))] ++ (← carrier))
  if (n == `Zero.zero || n == `One.one) && k == 2 then
    return c.node "num" id ([("value", Json.str (if n == `Zero.zero then "0" else "1"))] ++ (← carrier))
  if (n == `Top.top || n == `Bot.bot) && k == 2 then
    return c.node (if n == `Top.top then "top" else "bot") id (← carrier)
  if n == `Set.univ && k == 1 then return c.node "univ" id (← carrier)
  if n == `EmptyCollection.emptyCollection && k == 2 then return c.node "empty" id (← carrier)
  -- Operations. A heterogeneous one (`HAdd.hAdd α β γ`) is taken in the type of its value.
  if let some (_, w) := mathOperations.find? (·.1 == n) then
    if !expl.isEmpty then
      let mut ops := #[]
      for i in expl do ops := ops.push (← arg i)
      let car ← if k == 6 && (n.getPrefix.toString.startsWith "H") then do
          pure [("in", ← arg 2)]
        else carrier
      return c.node "op" id ([("op", Json.str w), ("args", Json.arr ops)] ++ car)
  if n == `Inner.inner && k ≥ 2 then
    return c.node "op" id [("op", "inner"), ("args", Json.arr #[← arg (k - 2), ← arg (k - 1)]),
      ("field", ← arg 0)]
  -- Types.
  if k == 0 then
    if let some (_, w) := mathTypes.find? (·.1 == n) then return c.node "type" id [("name", Json.str w)]
  if n == ``Subtype && k == 2 then
    -- The elements of a set or of a set-like structure (`↥(Lp ℝ 2 μ)`, which Lean elaborates as
    -- `{x // x ∈ Lp ℝ 2 μ}`): that structure, as a type.
    if let .lam _ _ b _ := args[1]!.consumeMData then
      let b := b.consumeMData
      if b.isAppOfArity `Membership.mem 5 && !(b.getArg! 3).hasLooseBVars &&
          (b.getArg! 4).consumeMData == .bvar 0 &&
          !c.showsAt (pos.pushNaryArg 2 1).pushBindingBody then
        let sp := (pos.pushNaryArg 2 1).pushBindingBody.pushNaryArg 5 3
        return c.node "coe" id [("kind", "sort"), ("of", ← mathOf c (b.getArg! 3) sp)]
    return ← predMath c "subtype" args[1]! (pos.pushNaryArg 2 1) id []
  if let some (_, w, names) := mathShapes.find? (·.1 == n) then
    if expl.size == names.length then
      let mut fs : List (String × Json) := []
      for (nm, i) in names.zip expl.toList do fs := fs ++ [(nm, ← arg i)]
      let extra : List (String × Json) := match w, n with
        | "interval", .str _ s => [("kind", Json.str s)]
        | _, _ => []
      let car ← if w == "interval" || w == "singleton" then carrier else pure []
      return c.node w id (extra ++ fs ++ car)
  if let some (_, w) := mathMaps.find? (·.1 == n) then
    if expl.size == 3 then
      let σ := args[expl[0]!]!.consumeMData
      let σp := pos.pushNaryArg k expl[0]!
      let scalars ← if σ.isAppOf `RingHom.id && σ.getAppNumArgs ≥ 1 && !c.showsAt σp then do
          pure [("field", ← mathOf c σ.getAppArgs[0]! (σp.pushNaryArg σ.getAppNumArgs 0))]
        else do pure [("semilinear", ← mathOf c σ σp)]
      return c.node w id (scalars ++ [("domain", ← arg expl[1]!), ("codomain", ← arg expl[2]!)])
  if let some (_, w, at_, names) := mathBinders.find? (·.1 == n) then
    if expl.size == names.length + 1 && at_ < expl.size then
      let others := (expl.toList.eraseIdx at_)
      let mut fs : List (String × Json) := []
      for (nm, i) in names.zip others do fs := fs ++ [(nm, ← arg i)]
      return ← predMath c w args[expl[at_]!]! (pos.pushNaryArg k expl[at_]!) id fs
  -- Measures.
  if n == `MeasureTheory.MeasureSpace.volume && k ≥ 1 then
    return c.node "volume" id [("space", ← arg 0)]
  -- A representative of an a.e. class: the class it represents, through the coercion from `Lp`.
  if n == `MeasureTheory.AEEqFun.cast && !expl.isEmpty then
    let i := expl[0]!
    let x := args[i]!.consumeMData
    let xp := pos.pushNaryArg k i
    let (x, xp) := match x.getAppFn with
      | .const q _ =>
        if (q == `Subtype.val || q == `MeasureTheory.Lp.toAEEqFun) && x.getAppNumArgs ≥ 1 &&
            !c.showsAt xp then
          (x.getArg! (x.getAppNumArgs - 1), xp.pushNaryArg x.getAppNumArgs (x.getAppNumArgs - 1))
        else (x, xp)
      | _ => (x, xp)
    let rest ← (List.range (k - i - 1)).mapM fun j => arg (i + 1 + j)
    let rep := c.node "rep" (c.pfx ++ toString (headPos (k - i - 1) pos)) [("of", ← mathOf c x xp)]
    if rest.isEmpty then return rep
    return c.node "app" id [("fn", rep), ("args", Json.arr rest.toArray)]
  -- A bundled map, or a measure, applied: `Φ x`, `μ s`.
  if n == `DFunLike.coe && k ≥ 5 then
    let f := args[4]!
    let rest ← (List.range (k - 5)).mapM fun j => arg (5 + j)
    let ty ← try whnfR (← instantiateMVars (← inferType f)) catch _ => pure f
    let isMeasure := ty.isAppOf `MeasureTheory.Measure || ty.isAppOf `MeasureTheory.OuterMeasure
    if isMeasure && rest.length == 1 then
      return c.node "measure_of" id [("measure", ← arg 4), ("set", rest[0]!)]
    if rest.isEmpty then return c.node "coe" id [("kind", "fun"), ("of", ← arg 4)]
    return c.node "map_apply" id [("map", ← arg 4), ("args", Json.arr rest.toArray)]
  -- Coercions, with the types they go between.
  if let some info ← getCoeFnInfo? n then
    if k ≥ info.numArgs && info.coercee < info.numArgs then
      let x := args[info.coercee]!
      let kind := match info.type with
        | .coe => "coe" | .coeFun => "fun" | .coeSort => "sort"
      let cid := c.pfx ++ toString (headPos (k - info.numArgs) pos)
      let types : List (String × Json) ← if info.type matches .coe then do
          pure [("from", ← typeMath c x), ("to", ← typeMath c (mkAppN e.getAppFn (args.extract 0 info.numArgs)))]
        else pure []
      let cj := c.node "coe" cid ([("kind", Json.str kind), ("fn", Json.str n.toString),
        ("of", ← arg info.coercee)] ++ types)
      if k == info.numArgs then return cj
      let mut rest := #[]
      for i in [info.numArgs:k] do rest := rest.push (← arg i)
      return c.node "app" id [("fn", cj), ("args", Json.arr rest)]
  -- A field of an object (not of a class): `s.path`, through the parents it inherits from.
  if let some info := env.getProjectionFnInfo? n then
    if !info.fromClass && k > info.numParams then
      let (s, sp, via) := peelParents c env args[info.numParams]! (pos.pushNaryArg k info.numParams)
      let fid := c.pfx ++ toString (headPos (k - info.numParams - 1) pos)
      let field := match n with | .str _ s => s | _ => n.toString
      let fj := c.node "field" fid [("of", ← mathOf c s sp), ("field", Json.str field),
        ("structure", Json.str n.getPrefix.toString), ("projection", Json.str n.toString),
        ("via", toJson via)]
      if k == info.numParams + 1 then return fj
      let mut rest := #[]
      for i in expl do
        if i > info.numParams then rest := rest.push (← arg i)
      return c.node "app" id [("fn", fj), ("args", Json.arr rest)]
  -- A named function or predicate written as an application: its explicit arguments in order.
  -- One with notation of its own that is not read above stays exact Lean.
  if hasNotation env n then return ← exactMath c e pos id
  let mut out := #[]
  for i in expl do out := out.push (← arg i)
  return c.node "apply" id [("name", Json.str n.toString), ("args", Json.arr out),
    ("class", toJson (isClass env n))]

end

/-- The `math` of a printed expression `e`, at `root` (identities prefixed `pfx`), the statement's
variables numbered by `vars`, the instance arguments to print `shown` (by positions in `e`). A
failure, including running out of heartbeats, is a node of exact Lean that records it. -/
def mathField (e : Expr) (vars : Array FVarId) (root : SubExpr.Pos) (pfx : String)
    (shown : Option Shown := none) : MetaM Json := do
  let budget ← IO.mkRef maxMathNodes
  let s := shown.getD {}
  let c : MathCtx := ({ vars, pfx, budget } : MathCtx).showing (s.at root)
  tryCatchRuntimeEx (withCurrHeartbeats do mathOf c (← instantiateMVars e) root) fun err => do
    return Json.mkObj [("k", "lean"), ("id", Json.str (pfx ++ toString root)),
      ("error", Json.str s!"probe-error: {← err.toMessageData.toString}")]

/-- A printed expression (`ppJson`) with its mathematics (`math`). -/
def ppMathJson (e : Expr) (vars : Array FVarId := #[]) (root : SubExpr.Pos := .root)
    (pfx : String := "") (shown : Option Shown := none) : MetaM Json :=
  return Json.mkObj ((← ppFields e vars root pfx shown)
    ++ [("math", ← mathField e vars root pfx shown)])

/-! ## A definition at its actual arguments

An application of one of the project's definitions inside a printed expression (`JetBound f S
(n + 5) C`) is expanded where it stands. A definition given by a body is its body with those
arguments substituted (`Expr.beta`: a bound variable is never captured), checked by Lean to have
the application's type; arguments not supplied stay parameters. A definition given by equations
is each equation theorem whose left side matches the application, specialised to its arguments,
with the variables and conditions that remain, and checked by Lean to follow from the theorem.
An expansion has identities of its own (prefixed `<occurrence>=`), apart from those of the
general definition and of the statement. Display only. -/

/-- At most this many applications of one printed expression are expanded; the record says how
many more there are. -/
def maxExpansions : Nat := 16

/-- How deep a statement's applications are expanded: an application, and those inside its
expansion. Further definitions stay references to their declarations. -/
def statementDepth : Nat := 2

/-- At most this many nodes of one printed expression are visited looking for applications. -/
def maxVisits : Nat := 4000

/-- Whether `c` is a definition Lean generates for a declaration rather than one the project
writes. Lean marks those it keeps out of the names it offers a user (`allowCompletion`): an
inductive type's `recOn`, `casesOn`, `below`, `brecOn`, `noConfusion`, `noConfusionType`,
`ctorIdx`, `toCtorIdx`, `ctorElim`, `ctorElimType` and constructor eliminators (`C.elim`),
matchers and internal names. A definition under one of those (`brecOn.go`) is generated with it.
Two that Lean generates without the mark are taken by their names, which only Lean can give
them: an enumeration's `noConfusionType`, and a constructor's `noConfusion` on older versions of
Lean (4.24). -/
def generated (env : Environment) (c : Name) : Bool :=
  let p := c.getPrefix
  !allowCompletion env c || (env.contains p && !allowCompletion env p) ||
    match c, env.find? p with
    | .str _ "noConfusionType", some (.inductInfo _) | .str _ "noConfusion", some (.ctorInfo _) =>
      true
    | _, _ => false

/-- Whether an application of `c` is expanded: a definition of the project's (`inside`) that a
reader looks for and Lean did not generate, of data or of a predicate, and not an instance or a
structure's projection. -/
def expandable (inside : Name → Bool) (c : Name) : MetaM Bool := do
  let env ← getEnv
  let some (.defnInfo d) := env.find? c | return false
  unless inside c && userFacing c && !generated env c do return false
  if (← isInstance c) || (← isProjectionFn c) then return false
  return !(← isProp d.type)

/-- How a definition's parameters are written and named, for its first `n` arguments. -/
def paramInfos (type : Expr) (n : Nat) : MetaM (Array (Name × BinderInfo)) :=
  forallBoundedTelescope type (some n) fun xs _ => xs.mapM fun x => do
    let d ← x.fvarId!.getDecl
    return (d.userName, d.binderInfo)

/-- The statement `t` (the type of `thm`) with each of its leading variables replaced by the
value its metavariable in `ms` was assigned, and those left unassigned kept as hypotheses, in
their order. The result is checked to follow from `thm`. -/
partial def keepUndetermined (thm : Expr) (ms : Array Expr) (t : Expr) (i : Nat)
    (kept : Array Expr) : MetaM Expr := do
  match t with
  | .forallE n d b bi =>
    let m ← instantiateMVars ms[i]!
    if m.isMVar then
      withLocalDecl n bi (← instantiateMVars d) fun x => do
        m.mvarId!.assign x
        keepUndetermined thm ms (b.instantiate1 x) (i + 1) (kept.push x)
    else keepUndetermined thm ms (b.instantiate1 m) (i + 1) kept
  | _ =>
    let stmt ← mkForallFVars kept (← instantiateMVars t)
    let prf ← mkLambdaFVars kept (← instantiateMVars (mkAppN thm ms))
    check prf
    unless ← isDefEq (← inferType prf) stmt do
      throwError "the specialised equation does not follow from {thm}"
    return stmt

/-- The equation `eqn` of a definition at the application `e`, when its left side matches it:
the statement with every variable the match determines replaced by its value, and the others
(variables, and conditions such as a case excluded by an earlier pattern) kept as hypotheses.
Run it under `withoutModifyingState`: it assigns metavariables. -/
def specialiseEquation (eqn : Name) (us : List Level) (e : Expr) : MetaM (Option Expr) := do
  let ci ← getConstInfo eqn
  let lvls ← if ci.levelParams.length == us.length then pure us
    else ci.levelParams.mapM fun _ => mkFreshLevelMVar
  let thm := mkConst eqn lvls
  let ty ← inferType thm
  let (ms, _, body) ← forallMetaTelescope ty
  let some (_, lhs, _) := body.eq? | return none
  let la := lhs.getAppArgs
  let ea := e.getAppArgs
  unless lhs.getAppFn.constName? == e.getAppFn.constName? && la.size == ea.size do return none
  for (a, b) in la.zip ea do
    unless ← isDefEq a b do return none
  some <$> keepUndetermined thm ms ty 0 #[]

mutual

/-- The parameters of a definition (the leading `fun` binders of its value) and the body under
them, each printed with positions rooted at the value, so that the body's sub-terms have the
identities they have in `value`. Unless `bind`, the parameters are not numbered among the
variables `vars` (an expansion's parameters are not variables of the statement). The body's
applications of the project's definitions are expanded to `depth` (`ppExpanded`); in an
equation (`eqn`), not the application its left side states. The instance arguments `whole` says
(those of the value, `instancesToShow`, by positions in it) are printed. -/
partial def paramsAndBody (e : Expr) (acc : Array Json := #[]) (vars : Array FVarId := #[])
    (pos : SubExpr.Pos := .root) (pfx : String := "") (lambdas : Bool := true) (bind : Bool := true)
    (inside : Name → Bool := fun _ => false) (depth : Nat := 0) (eqn : Bool := false)
    (whole : Option Shown := none) : MetaM (Array Json × Json) := do
  match e, lambdas with
  | .lam n t b bi, true | .forallE n t b bi, false =>
    let tj ← ppMathJson t vars pos.pushBindingDomain pfx (Shown.part whole pos.pushBindingDomain)
    withLocalDecl n bi t fun x => do
      let j := Json.mkObj [("name", binderName n), ("binder", binderStr bi),
        ("id", Json.str (pfx ++ toString pos)), ("type", tj),
        ("proposition", toJson (← isProp t))]
      paramsAndBody (b.instantiate1 x) (acc.push j) (if bind then vars.push x.fvarId! else vars)
        pos.pushBindingBody pfx lambdas bind inside depth eqn whole
  | _, _ => return (acc, ← ppExpanded inside depth e vars pos pfx eqn (Shown.part whole pos))

/-- The fields of a printed expression (`ppFields`), with the expansions of the applications of
the project's definitions inside it (`expansions`) when `depth` is positive. When `e` is an
equation (`eqn`), the application its left side states is the one being expanded: only its
arguments and the right side are. -/
partial def ppExpanded (inside : Name → Bool) (depth : Nat) (e : Expr) (vars : Array FVarId)
    (root : SubExpr.Pos) (pfx : String := "") (eqn : Bool := false) (shown : Option Shown := none) :
    MetaM Json := do
  let fields := (← ppFields e vars root pfx shown) ++ [("math", ← mathField e vars root pfx shown)]
  if depth == 0 then return Json.mkObj fields
  let found ← IO.mkRef ((0, 0) : Nat × Nat)
  let out ← if eqn && e.isAppOfArity ``Eq 3 then do
      let lhs := e.getArg! 1
      let lp := root.pushNaryArg 3 1
      let la := lhs.getAppArgs
      let mut acc := #[]
      for i in [:la.size] do
        acc := acc ++
          (← expansionsIn inside depth vars pfx found la[i]! (lp.pushNaryArg la.size i))
      pure (acc ++ (← expansionsIn inside depth vars pfx found (e.getArg! 2) (root.pushNaryArg 3 2)))
    else expansionsIn inside depth vars pfx found e root
  if out.isEmpty then return Json.mkObj fields
  return Json.mkObj (fields ++ [("expansions", Json.arr out),
    ("expansions_omitted", toJson ((← found.get).1 - out.size))])

/-- The applications of the project's definitions inside `e` (at `pos`), outermost first, each
expanded in the local context where it stands. Only what is printed is searched: the explicit
arguments of an application, not its implicit and instance arguments (whose terms can be very
large shared structures). `found` counts the applications and the nodes visited; applications
after the first `maxExpansions` are counted only, and the search stops after `maxVisits`
nodes. -/
partial def expansionsIn (inside : Name → Bool) (depth : Nat) (vars : Array FVarId) (pfx : String)
    (found : IO.Ref (Nat × Nat)) (e : Expr) (pos : SubExpr.Pos) : MetaM (Array Json) := do
  found.modify fun (n, v) => (n, v + 1)
  if (← found.get).2 > maxVisits then return #[]
  match e with
  | .app .. =>
    let f := e.getAppFn
    let args := e.getAppArgs
    let mut out := #[]
    if let .const c us := f then
      if ← expandable inside c then
        found.modify fun (n, v) => (n + 1, v)
        if (← found.get).1 ≤ maxExpansions then
          out := out.push (← expansionAt inside depth vars pfx e c us pos)
    else
      out := out ++ (← expansionsIn inside depth vars pfx found f (pos.pushNaryFn args.size))
    let explicit ← try
        let info ← getFunInfoNArgs f args.size
        pure (info.paramInfo.map (·.binderInfo.isExplicit))
      catch _ => pure #[]
    for i in [:args.size] do
      if explicit.getD i true then
        out := out ++
          (← expansionsIn inside depth vars pfx found args[i]! (pos.pushNaryArg args.size i))
    return out
  | .lam n t b bi | .forallE n t b bi =>
    let a ← expansionsIn inside depth vars pfx found t pos.pushBindingDomain
    withLocalDecl n bi t fun x => do
      return a ++
        (← expansionsIn inside depth vars pfx found (b.instantiate1 x) pos.pushBindingBody)
  | .mdata _ b => expansionsIn inside depth vars pfx found b pos
  | _ => return #[]

/-- The expansion of the application `e` of `c` at `pos`: its arguments, by the definition's
parameters; and the body at those arguments, or the equations that apply to them. A failure is
recorded on the expansion (`error`) and stops nothing else. -/
partial def expansionAt (inside : Name → Bool) (depth : Nat) (vars : Array FVarId) (pfx : String)
    (e : Expr) (c : Name) (us : List Level) (pos : SubExpr.Pos) : MetaM Json := do
  let at_ := pfx ++ toString pos
  let xp := at_ ++ "="
  let base : List (String × Json) := [("at", Json.str at_), ("id", Json.str xp),
    ("name", Json.str c.toString)]
  let act : MetaM Json := withCurrHeartbeats do
    let ci ← getConstInfo c
    let args := e.getAppArgs
    let infos ← paramInfos (ci.instantiateTypeLevelParams us) args.size
    let mut argsJ : Array Json := #[]
    for i in [:args.size] do
      let (n, bi) := infos[i]?.getD (.anonymous, .default)
      -- A parameter without a written name (one matched by a pattern) has none here.
      let nm := if n.hasMacroScopes then "" else binderName n
      argsJ := argsJ.push (Json.mkObj [("name", Json.str nm),
        ("binder", Json.str (binderStr bi)),
        ("value", ← ppMathJson args[i]! vars (pos.pushNaryArg args.size i) pfx)])
    let eqs? ← getEqnsFor? c
    let byEqns := match eqs? with
      | some eqs => eqs.size > 1
      | none => false
    let byEqns := byEqns || (eqs?.isSome && (← isRecursiveDefinition c))
    if let some eqs := eqs? then
      if byEqns then
        let mut applied : Array Json := #[]
        let mut other : Array Json := #[]
        for q in eqs.toList.take maxEquations do
          let r ← withoutModifyingState do
            match ← specialiseEquation q us e with
            | some stmt =>
              let qp := xp ++ q.toString ++ ":"
              let sj ← ppJson stmt vars .root qp
              let (params, eqn) ← paramsAndBody stmt #[] vars .root qp (lambdas := false)
                (bind := false) inside (depth - 1) (eqn := true)
              pure (some (Json.mkObj [("name", Json.str q.toString), ("statement", sj),
                ("params", Json.arr params), ("equation", eqn)]))
            | none => pure none
          match r with
          | some j => applied := applied.push j
          | none => other := other.push (Json.str q.toString)
        return Json.mkObj (base ++ [("defined_by", Json.str "equations"),
          ("args", Json.arr argsJ), ("equations", Json.arr applied),
          ("equations_not_applying", Json.arr other),
          ("equations_omitted", toJson (eqs.size - min eqs.size maxEquations)),
          ("checked", Json.bool true)])
    let v := (ci.instantiateValueLevelParams! us).beta args
    check v
    unless ← isDefEq (← inferType v) (← inferType e) do
      throwError "the expansion does not have the type of the application"
    -- Parameters left unapplied stay parameters of the expansion.
    lambdaTelescope v fun xs b => do
      let mut params : Array Json := #[]
      let mut p := SubExpr.Pos.root
      for x in xs do
        let d ← x.fvarId!.getDecl
        params := params.push (Json.mkObj [("name", Json.str (binderName d.userName)),
          ("binder", Json.str (binderStr d.binderInfo)), ("id", Json.str (xp ++ toString p)),
          ("type", ← ppMathJson d.type vars p.pushBindingDomain xp),
          ("proposition", toJson (← isProp d.type))])
        p := p.pushBindingBody
      let bodyJ ← ppExpanded inside (depth - 1) b vars p xp
      return Json.mkObj (base ++ [("defined_by", Json.str "body"), ("args", Json.arr argsJ),
        ("params", Json.arr params), ("body", bodyJ), ("checked", Json.bool true)])
  tryCatchRuntimeEx act fun err => do
    return Json.mkObj (base ++ [("error",
      Json.str s!"probe-error: {← err.toMessageData.toString}")])

end

/-! ## Properties carried by a type

A condition can be part of an object's type rather than a hypothesis of the statement: the
predicate of a subtype, a proof field of a structure, the law of a class. For each object of a
statement whose type is a structure (a subtype and a class are structures) with a field that is
a proposition, every field of the structure is projected from the object, inherited fields
included and each once (`getStructureFieldsFlattened`), and exported with its statement as it
applies to that object, whether it is data or a proposition, and where it comes from (the
structure, the parent structure that declares it, the projection). Display only. -/

/-- At most this many fields of one object are exported; the record says how many more there
are. -/
def maxFields : Nat := 32

/-- The structure that declares the field `f` of the structure `S`: `S` itself, a parent it
embeds (`findField?`), or a parent whose fields it copies because they overlap an earlier
parent's (a diamond), followed up to the structure whose declaration states the field. -/
partial def fieldOrigin (env : Environment) (S f : Name) : Name :=
  match findField? env S f with
  | some D =>
    if D != S then fieldOrigin env D f
    else
      let copied := (getStructureParentInfo env S).find? fun p =>
        !p.subobject && (getStructureFieldsFlattened env p.structName false).contains f
      match copied with
      | some p => fieldOrigin env p.structName f
      | none => S
  | none => S

/-- The field `f` of the structure `S`, projected from `x` (an object of `S`): its statement at
`x` (`type`, positions prefixed by `pfx`), whether it is data or a proposition, where it comes
from (the structure that declares it, the parent projections that lead there from `S`, `via`,
and the field's projection, module and range), the variables among `vars` its statement
mentions (`depends`, by number) and the reason it holds of `x` (`basis`). Returns whether the
field is a proposition. -/
def fieldJson (x : Expr) (S f : Name) (vars : Array FVarId) (pfx basis : String)
    (showInstances : Bool := false) : MetaM (Json × Bool) := do
  let env ← getEnv
  let p ← mkProjection x f
  let t ← instantiateMVars (← inferType p)
  let prop ← isProp t
  let decl := fieldOrigin env S f
  let proj := getProjFnForField? env decl f
  let via := (getPathToBaseStructure? env decl S).getD []
  let mut deps : Array Nat := #[]
  for i in [:vars.size] do
    if t.containsFVar vars[i]! then deps := deps.push i
  let j := Json.mkObj [("field", f.toString),
    ("kind", if prop then "proposition" else "data"),
    ("basis", Json.str basis),
    ("structure", S.toString), ("declared_in", decl.toString),
    ("inherited", toJson (decl != S)),
    ("via", toJson (via.map toString)),
    ("projection", match proj with | some q => Json.str q.toString | none => Json.null),
    ("module", match proj with
      | some q => Json.str (moduleOf env q).toString | none => Json.null),
    ("range", ← match proj with | some q => rangeJson q | none => pure Json.null),
    ("term", Json.str (toString (← ppExpr p))),
    ("depends", toJson deps),
    ("type", ← ppMathJson t vars .root s!"{pfx}{f}:"
      (← if showInstances then some <$> instancesToShow t else pure none))]
  return (j, prop)

/-- The fields carried by the type of `x` (`properties`), each with its statement specialised to
`x` (`fieldJson`); nothing when the type is not a structure or has no field that is a
proposition. An object of a type that is a proposition (`x` a proof) has properties only when
`ofProp` is set, and a conjunction or an equivalence never has (`logic` shows its parts). Each
property's `basis` is `type` (included in the type of the object), `premise` for the fields of
an assumption (`ofProp`: what it states), or the `basis` given. The positions of a field's
statement are prefixed by `pfx` and the field's name. A failure is recorded
(`properties_error`) and stops nothing else. -/
def propertiesOf (x : Expr) (vars : Array FVarId) (pfx : String) (ofProp : Bool := false)
    (basis : Option String := none) : MetaM (List (String × Json)) := do
  let act : MetaM (List (String × Json)) := withCurrHeartbeats do
    let env ← getEnv
    let ty ← whnfR (← instantiateMVars (← inferType x))
    let .const S _ := ty.getAppFn | return []
    unless isStructure env S do return []
    if S == ``And || S == ``Iff then return []
    if (← isProp ty) != ofProp then return []
    let fields := getStructureFieldsFlattened env S (includeSubobjectFields := false)
    let why := basis.getD (if ofProp then "premise" else "type")
    let mut out : Array Json := #[]
    let mut anyProp := false
    for f in fields.toList.take maxFields do
      let (j, prop) ← fieldJson x S f vars pfx why
      anyProp := anyProp || prop
      out := out.push j
    unless anyProp do return []
    return [("properties", Json.arr out),
      ("properties_omitted", toJson (fields.size - out.size))]
  tryCatchRuntimeEx act fun err => do
    return [("properties_error", Json.str s!"probe-error: {← err.toMessageData.toString}")]

/-- What a structure (a class included) is made of (`structure`): its parameters, its parents
(`extends`, each with its projection and whether it is embedded) and every field, inherited ones
included and each once, with its statement at an object `self` of the structure at its
parameters (`fieldJson`, positions prefixed `self#<field>:`; the parameters are the variables
`0`, `1`, …, and `self` the last). A structure that extends another thus shows exactly the
fields it adds: those it declares. A failure is recorded (`structure_error`). Display only. -/
def structureFields (n : Name) : MetaM (List (String × Json)) := do
  let env ← getEnv
  unless isStructure env n do return []
  let act : MetaM (List (String × Json)) := withCurrHeartbeats do
    let ci ← getConstInfo n
    -- The instance arguments a reader must see, in the parameters' types and in each field's
    -- (an explicit σ-algebra, say: `Measurable[m] f` is not `Measurable f`).
    let whole ← instancesToShow ci.type
    forallTelescope ci.type fun xs _ => do
      let mut params : Array Json := #[]
      let mut pos := SubExpr.Pos.root
      for i in [:xs.size] do
        let d ← xs[i]!.fvarId!.getDecl
        params := params.push (Json.mkObj [("name", Json.str (binderName d.userName)),
          ("binder", Json.str (binderStr d.binderInfo)), ("id", Json.str ("type:" ++ toString pos)),
          ("type", Json.mkObj (← ppFields d.type ((xs.extract 0 i).map (·.fvarId!))
            pos.pushBindingDomain "type:" (Shown.part (some whole) pos.pushBindingDomain))),
          ("proposition", toJson (← isProp d.type))])
        pos := pos.pushBindingBody
      let parents := (getStructureParentInfo env n).map fun p => Json.mkObj [
        ("structure", Json.str p.structName.toString), ("projection", Json.str p.projFn.toString),
        ("subobject", toJson p.subobject)]
      let ty := mkAppN (mkConst n (ci.levelParams.map mkLevelParam)) xs
      withLocalDeclD `self ty fun s => do
        let vars := (xs.map (·.fvarId!)).push s.fvarId!
        let fields := getStructureFieldsFlattened env n (includeSubobjectFields := false)
        let mut out : Array Json := #[]
        for f in fields.toList.take maxFields do
          out := out.push (← fieldJson s n f vars "self#" "type" (showInstances := true)).1
        return [("structure", Json.mkObj [("class", toJson (isClass env n)),
          ("params", Json.arr params), ("parents", Json.arr parents),
          ("fields", Json.arr out), ("fields_omitted", toJson (fields.size - out.size))])]
  tryCatchRuntimeEx act fun err => do
    return [("structure_error", Json.str s!"probe-error: {← err.toMessageData.toString}")]

/-- What a construction establishes: for a definition whose value is an object of a structure
with a field that is a proposition (`def build (N : Nat) : Concrete`), the fields of its value at
its parameters (`result_properties`, as `propertiesOf` gives them, positions prefixed
`result#<field>:`), each with the basis `definition`: the definition's value proves it. The
parameters are the variables `0`, `1`, …. A projection, a structure's parent projection among
them, constructs nothing: its value's fields are its argument's. A failure is recorded
(`result_properties_error`). -/
def resultProperties (n : Name) (ci : ConstantInfo) : MetaM (List (String × Json)) := do
  if ← isProjectionFn n then return []
  let env ← getEnv
  if isStructure env n.getPrefix &&
      (getStructureParentInfo env n.getPrefix).any (·.projFn == n) then return []
  let act : MetaM (List (String × Json)) := withCurrHeartbeats do
    forallTelescope ci.type fun xs r => do
      if r.isSort || (← isProp r) then return []
      let c := mkAppN (mkConst n (ci.levelParams.map mkLevelParam)) xs
      let fs ← propertiesOf c (xs.map (·.fvarId!)) "result#" (basis := some "definition")
      return fs.map fun (k, v) => ("result_" ++ k, v)
  tryCatchRuntimeEx act fun err => do
    return [("result_properties_error",
      Json.str s!"probe-error: {← err.toMessageData.toString}")]

/-! ## The statement as one tree

The whole proposition as one tree (`tree`): every binder, whether it opens the statement, stands
inside its conclusion or inside one of its hypotheses, is a node of the same form, and every
connective is a node with its parts. The binders that open the statement (`binders`) and its
conclusion (`conclusion`) are read off the same walk. Display only; it changes no record that is
assessed. -/

/-- Where a node of the tree stands: the connectives around it, outermost first (`within`: `and`,
`or`, `iff`, `not`, `if` and `then` for the two sides of an implication, `assume` inside a
hypothesis of the statement), the objects bound around it, by number (`after`: what it may depend
on), and the word for the nearest negation, alternative, equivalence, premise or hypothesis that
encloses it (`decided`), if any. -/
structure Place where
  within : Array String := #[]
  after : Array Nat := #[]
  decided : Option String := none

/-- The place inside the connective `c`. -/
def Place.enter (p : Place) (c : String) : Place :=
  let word : Option String := match c with
    | "not" => some "denied"
    | "or" => some "alternative"
    | "iff" => some "equivalent"
    | "if" => some "assumed"
    | "assume" => some "assumed"
    | _ => none
  { p with within := p.within.push c,
           decided := match word with | some w => some w | none => p.decided }

/-- How a binder at `p` stands in the statement (`scope`): as the nearest enclosing negation,
alternative, equivalence, premise or hypothesis decides (`denied`, `alternative`, `equivalent`,
`assumed`); outside all of them, a "there is" is `produced` (the statement establishes it) and any
other binder is `given` (whoever uses the statement chooses it). With where it stands. -/
def Place.fields (p : Place) (op : String) : List (String × Json) :=
  let scope := p.decided.getD (if op == "exists" then "produced" else "given")
  [("scope", Json.str scope), ("within", toJson p.within), ("after", toJson p.after)]

/-- Whether a proposition has a shape the tree shows: a connective or a quantifier at its head. -/
def shaped (e : Expr) : Bool :=
  e.isAppOfArity ``And 2 || e.isAppOfArity ``Or 2 || e.isAppOfArity ``Iff 2
    || e.isAppOfArity ``Not 1 || (isExistsApp e).isSome || e.isForall

/-- The tree of `e`, at position `pos` of the whole proposition, standing at `p`. A conjunction,
disjunction, equivalence, negation or implication is a node with its parts (`args`). A "for
every" or a "there is" is a node with its variable's name and number (`var`), how it is written
(`binder`), whether it binds an object or a proof (`supplies`), its type, the properties its type
carries, where it stands (`Place.fields`) and its body as its one part. Anything else is a leaf,
pretty-printed, with the applications of the project's definitions expanded to `depth`. `vars` is
threaded through the tree, so that every variable has a number of its own: two witnesses in
sibling parts never share one. Each node carries its position (`id`). -/
partial def treeJson (inside : Name → Bool) (depth : Nat) (vars : Array FVarId) (e : Expr)
    (pos : SubExpr.Pos) (p : Place) (whole : Option Shown := none) :
    MetaM (Json × Array FVarId) := do
  let node := fun (op : String) (args : Array Json) =>
    Json.mkObj [("op", Json.str op), ("id", Json.str (toString pos)), ("args", Json.arr args)]
  let op := if e.isAppOfArity ``And 2 then some "and"
    else if e.isAppOfArity ``Or 2 then some "or"
    else if e.isAppOfArity ``Iff 2 then some "iff" else none
  if let some o := op then
    let (a, vars) ← treeJson inside depth vars e.appFn!.appArg! pos.pushAppFn.pushAppArg (p.enter o)
      whole
    let (b, vars) ← treeJson inside depth vars e.appArg! pos.pushAppArg (p.enter o) whole
    return (node o #[a, b], vars)
  if e.isAppOfArity ``Not 1 then
    let (a, vars) ← treeJson inside depth vars e.appArg! pos.pushAppArg (p.enter "not") whole
    return (node "not" #[a], vars)
  let binder : String → Name → Expr → Expr → BinderInfo → SubExpr.Pos →
      MetaM (Json × Array FVarId) := fun op n t body bi at_ => do
    let tj ← ppExpanded inside depth t vars at_.pushBindingDomain
      (shown := Shown.part whole at_.pushBindingDomain)
    let data := !(← isProp t)
    withLocalDecl n bi t fun x => do
      let idx := vars.size
      let vs := vars.push x.fvarId!
      let props ← propertiesOf x vs s!"{at_}#"
      let (b, vs') ← treeJson inside depth vs (body.instantiate1 x) at_.pushBindingBody
        { p with after := if data then p.after.push idx else p.after } whole
      let fields : List (String × Json) := [("op", Json.str op),
        ("name", Json.str n.eraseMacroScopes.toString), ("var", toJson idx),
        ("id", Json.str (toString at_)), ("binder", Json.str (binderStr bi)),
        ("supplies", Json.str (if data then "data" else "proposition")), ("type", tj)]
      return (Json.mkObj (fields ++ p.fields op ++ [("args", Json.arr #[b])] ++ props), vs')
  if let .forallE n t body bi := e then
    if (← isProp t) && !body.hasLooseBVars then
      -- An implication inside a part: its premise is a part of its own, not an assumption of
      -- the whole statement.
      let (a, vars) ← treeJson inside depth vars t pos.pushBindingDomain (p.enter "if") whole
      let (b, vars) ← treeJson inside depth vars body pos.pushBindingBody (p.enter "then") whole
      return (node "implies" #[a, b], vars)
    return ← binder "forall" n t body bi pos
  match isExistsApp e with
  | some (_, .lam n t body bi) =>
    -- The witness is bound by the predicate `fun x => …`, the second argument of `Exists`.
    binder "exists" n t body bi pos.pushAppArg
  | _ => return (Json.mkObj [("leaf", ← ppExpanded inside depth e vars pos
      (shown := Shown.part whole pos))], vars)

/-- A binder that opens the statement, as `statementJson` meets it: its fields as one of the
statement's `binders`, its role, whether it binds an object, the properties its type carries and,
for a hypothesis, its proposition and the position of that proposition. -/
structure Opener where
  base : List (String × Json)
  role : String
  data : Bool
  extra : List (String × Json)
  hyp : Option (Expr × SubExpr.Pos) := none
  deriving Inhabited

/-- The tree of a hypothesis's proposition (`logic`), when it has a shape, its variables numbered
from `vars.size`; its nodes stand inside the hypothesis (`assume`) and may depend on the objects
`after`. Its leaves are printed without expansions (the hypothesis's type has them). A failure is
recorded (`logic_error`) and stops nothing else. -/
def hypothesisTree (inside : Name → Bool) (vars : Array FVarId) (t : Expr) (pos : SubExpr.Pos)
    (after : Array Nat) (whole : Option Shown := none) :
    MetaM (List (String × Json) × Array FVarId) := do
  unless shaped t do return ([], vars)
  let act : MetaM (List (String × Json) × Array FVarId) := withCurrHeartbeats do
    let (j, vs) ← treeJson inside 0 vars t pos (({ after := after } : Place).enter "assume") whole
    return ([("logic", j)], vs)
  tryCatchRuntimeEx act fun err => do
    return ([("logic_error", Json.str s!"probe-error: {← err.toMessageData.toString}")], vars)

/-- The proposition `e` as one tree (`tree`), with the binders that open it (`binders`) and its
conclusion (`conclusion`) read off the same walk. An opening universal binder is `forall` (data),
`hypothesis` (a proposition) or `instance`, an opening existential binder `exists`; in the tree,
that role is the node's `op`, its number is its place in `binders`, and a hypothesis with a shape
has its own tree (`logic`). Definitions are not unfolded: the binders are those written in the
specification. The opening binders are numbered first, in order, then the variables inside the
conclusion, then those inside each hypothesis. -/
partial def statementJson (inside : Name → Bool) (e : Expr) (acc : Array Opener := #[])
    (vars : Array FVarId := #[]) (pos : SubExpr.Pos := .root) (whole : Option Shown := none) :
    MetaM (Array Json × Json × Json) := do
  match e with
  | .forallE n t body bi =>
    let isHyp ← isProp t
    let role :=
      if bi.isInstImplicit then "instance" else if isHyp then "hypothesis" else "forall"
    let tj ← ppExpanded inside statementDepth t vars pos.pushBindingDomain
      (shown := Shown.part whole pos.pushBindingDomain)
    withLocalDecl n bi t fun x => do
      let hyps := (acc.filter (·.role == "hypothesis")).size
      let nm := if n.hasMacroScopes || n.isAnonymous then s!"h{hyps + 1}"
        else n.toString
      -- What an instance supplies: a proposition (`[Nonempty E]`) or data (`[Inhabited E]`).
      let supplies := if isHyp then "proposition" else "data"
      -- What the object's type carries. A hypothesis whose type is a structure of propositions
      -- (`[IsProbability Ω]`) lists what its fields state.
      let extra ← propertiesOf x (vars.push x.fvarId!) s!"{pos}#" (ofProp := isHyp)
      let base := [("role", Json.str role), ("name", Json.str nm),
        ("id", Json.str (toString pos)), ("type", tj), ("binder", Json.str (binderStr bi)),
        ("supplies", Json.str supplies)]
      let o : Opener := { base, role, data := !isHyp, extra,
                          hyp := if isHyp then some (t, pos.pushBindingDomain) else none }
      statementJson inside (body.instantiate1 x) (acc.push o) (vars.push x.fvarId!)
        pos.pushBindingBody whole
  | _ =>
    match isExistsApp e with
    | some (_, .lam n t body bi) =>
      let lam := pos.pushAppArg
      let tj ← ppExpanded inside statementDepth t vars lam.pushBindingDomain
        (shown := Shown.part whole lam.pushBindingDomain)
      let data := !(← isProp t)
      withLocalDecl n bi t fun x => do
        let props ← propertiesOf x (vars.push x.fvarId!) s!"{lam}#"
        let base := [("role", Json.str "exists"),
          ("name", Json.str n.eraseMacroScopes.toString), ("id", Json.str (toString lam)),
          ("type", tj), ("binder", Json.str (binderStr bi))]
        let o : Opener := { base, role := "exists", data, extra := props }
        statementJson inside (body.instantiate1 x) (acc.push o) (vars.push x.fvarId!)
          lam.pushBindingBody whole
    | _ =>
      -- The objects among the first `k` opening binders, by number.
      let objects := fun (k : Nat) => (List.range k).toArray.filter fun i => acc[i]!.data
      let (concl, vars') ← treeJson inside statementDepth vars e pos { after := objects acc.size }
        whole
      -- Each hypothesis's own tree, its variables numbered after the conclusion's.
      let mut vs := vars'
      let mut logics : Array (List (String × Json)) := #[]
      for i in [:acc.size] do
        match acc[i]!.hyp with
        | some (t, tp) =>
          let (l, vs') ← hypothesisTree inside vs t tp (objects i) whole
          vs := vs'
          logics := logics.push l
        | none => logics := logics.push []
      -- Each opening binder is a node whose one part is the rest of the statement.
      let mut tree := concl
      for k in (List.range acc.size).reverse do
        let o := acc[k]!
        let supplies : List (String × Json) := if o.role == "exists" then
            [("supplies", Json.str (if o.data then "data" else "proposition"))] else []
        let place : Place := { after := objects k }
        tree := Json.mkObj ([("op", Json.str o.role), ("var", toJson k)]
          ++ o.base.filter (·.1 != "role") ++ supplies ++ place.fields o.role
          ++ [("args", Json.arr #[tree])] ++ o.extra ++ logics[k]!)
      -- The conclusion: the one leaf, with its expansions, or the whole of it printed.
      let conclusion ← match concl.getObjVal? "leaf" with
        | .ok leaf => pure leaf
        | .error _ => pure (Json.mkObj (← ppFields e vars pos "" (Shown.part whole pos)))
      return (acc.map (Json.mkObj ·.base), conclusion, tree)

/-- Constants of the project that `e` uses directly. -/
def projectConsts (inside : Name → Bool) (e : Expr) : MetaM (Array String) := do
  let env ← getEnv
  return e.getUsedConstants.filter inside |>.map toString

/-! ## What a definition says

A definition is shown as it is written: its parameters and the body under them, or, for a
definition by pattern matching or recursion, the equations Lean derives from it (its equation
theorems, `getEqnsFor?`), each with its exact statement. The compiled value stays in `value`. -/

/-- The equation theorems of a definition, each with its exact statement and, read as an
equation, its variables (`params`) and the equation under them (`equation`). The positions of an
equation's sub-terms are prefixed by the theorem's name: an equation is not part of any other
expression. -/
def equationsJson (n : Name) : MetaM (Option (Array Name × Array Json)) := do
  let some eqs ← getEqnsFor? n | return none
  let mut out : Array Json := #[]
  for q in eqs.toList.take maxEquations do
    let ci ← getConstInfo q
    let pfx := q.toString ++ ":"
    let stmt ← ppJson ci.type #[] .root pfx
    let (params, eqn) ← paramsAndBody ci.type #[] #[] .root pfx (lambdas := false)
    out := out.push (Json.mkObj [("name", q.toString), ("statement", stmt),
      ("params", Json.arr params), ("equation", eqn)])
  return some (eqs, out)

/-- What a definition of data or of a predicate says (`defined_by`: `body` or `equations`), with
its parameters, body and the body's type (`result`), its equations, or the error that stopped their extraction. A
definition by recursion or with several equations is presented by its equations. The
extraction has its own heartbeat budget, and a failure is recorded here and stops nothing else. -/
def definitionFields (inside : Name → Bool) (n : Name) (type value : Expr)
    (typeShown valueShown : Option Shown := none) : MetaM (List (String × Json)) := do
  let act : MetaM (List (String × Json)) := withCurrHeartbeats do
    let eqns ← equationsJson n
    let recursive ← isRecursiveDefinition n
    let byEqns := match eqns with
      | some (eqs, _) => recursive || eqs.size > 1
      | none => false
    let eqFields : List (String × Json) := match eqns with
      | some (eqs, items) =>
        [("equations", Json.arr items), ("equation_names", toJson (eqs.map toString)),
         ("equations_omitted", toJson (eqs.size - items.size))]
      | none => [("equations", Json.null)]
    if byEqns then
      return [("defined_by", Json.str "equations")] ++ eqFields
    let (params, body) ← paramsAndBody value (inside := inside) (depth := 1) (whole := valueShown)
    -- The type of the body: the definition's type under its parameters, prefixed `type:` (its
    -- positions are in the type, not in the value).
    let result ← forallBoundedTelescope type (some params.size) fun xs r => do
      let pos := xs.foldl (fun p _ => p.pushBindingBody) SubExpr.Pos.root
      return Json.mkObj (← ppFields r (xs.map (·.fvarId!)) pos "type:" (Shown.part typeShown pos))
    return [("defined_by", Json.str "body"), ("params", Json.arr params), ("body", body),
      ("result", result)] ++ eqFields
  tryCatchRuntimeEx act fun err => do
    return [("defined_by", Json.null),
      ("definition_error", Json.str s!"probe-error: {← err.toMessageData.toString}")]

/-! ## Records -/

def emit (h : IO.FS.Handle) (j : Json) : IO Unit := h.putStrLn j.compress

/-- The project's constants among `used` that a declaration's record lists (`uses`): all but
those Lean names as internal, a private declaration judged by the name its author wrote. -/
def listedUses (inside : Name → Bool) (used : Array Name) : Json :=
  Json.arr ((used.filter fun u => inside u && !(privateToUserName u).isInternal).map
    (Json.str ·.toString))

def declRecord (inside : Name → Bool) (n : Name) (ci : ConstantInfo) : MetaM (Json × Array Name) := do
  let env ← getEnv
  let (lh, c, used) ← constPrint ci
  -- The instance arguments a reader must see (`instancesToShow`) in what a reader looks for: the
  -- type and value of a declaration its author wrote, not of a helper Lean generates.
  let typeShown ← if userFacing n then some <$> instancesToShow ci.type else pure none
  let sig := Json.mkObj (← ppFields ci.type (shown := Shown.part typeShown .root))
  -- Whether the type is a proposition: the declaration is a proof (a theorem, a proof Lean
  -- generates, a `Prop`-valued instance) and carries no data. Unknown when Lean cannot tell.
  let prop ← tryCatchRuntimeEx (some <$> isProp ci.type) fun _ => pure none
  let valueShown ← match ci, prop with
    | .defnInfo d, some false => if userFacing n then some <$> instancesToShow d.value else pure none
    | _, _ => pure none
  let value ← match ci, prop with
    | .defnInfo d, some false =>
      pure (Json.mkObj (← ppFields d.value (shown := Shown.part valueShown .root)))
    | _, _ => pure Json.null
  -- Whether the declaration is the tactic script Lean stores for a tactic default (`:= by tac`
  -- in a binder or a structure field: an auto-parameter, such as `Pos.pos._autoParam`): an
  -- internal, opaque definition of type `Lean.Syntax`. Running the script gives a proof, so it
  -- fixes nothing a statement says.
  let autoParam := match ci with
    | .defnInfo d => n.isInternal && d.type == mkConst ``Lean.Syntax && (d.hints matches .opaque)
    | _ => false
  -- What a definition says, for the definitions a reader looks for (not a compiler's helper, not
  -- an instance, not a proposition such as a locked statement).
  let defn ← match ci with
    | .defnInfo d =>
      if value != Json.null && userFacing n && !(← isInstance n) then definitionFields inside n ci.type d.value typeShown valueShown
      else pure []
    | _ => pure []
  -- What a structure is made of, and what a construction's value carries.
  let madeOf ← match ci with
    | .inductInfo _ => if userFacing n then structureFields n else pure []
    | .defnInfo _ => if defn.isEmpty then pure [] else resultProperties n ci
    | _ => pure []
  let doc ← findDocString? env n
  let fields : List (String × Json) := [
    ("record", "decl"), ("name", n.toString), ("kind", kindOf ci),
    ("module", (moduleOf env n).toString), ("range", ← rangeJson n),
    ("doc", match doc with | some d => Json.str d | none => Json.null),
    ("legacy_hash", lh), ("canon", c), ("signature", sig), ("value", value),
    ("proposition", toJson prop), ("auto_param", toJson autoParam),
    ("uses", listedUses inside used)]
  return (Json.mkObj (fields ++ defn ++ madeOf), used)

def emitClosure (h : IO.FS.Handle) (inside : Name → Bool) (root : Name) (used : Array Name)
    (seen : IO.Ref NameSet) : MetaM (Array String) := do
  let env ← getEnv
  let mut stack := used
  let mut members : Array String := #[]
  let mut visited : NameSet := {}
  while !stack.isEmpty do
    let n := stack.back!
    stack := stack.pop
    if visited.contains n || n == root then continue
    visited := visited.insert n
    unless inside n do continue
    let some c := env.find? n | continue
    members := members.push n.toString
    -- A member already emitted (by this closure or another) needs only the constants it uses,
    -- to follow; its record is written once. Each record has its own heartbeat budget: a
    -- closure can hold thousands.
    if (← seen.get).contains n then
      let (_, _, more) ← withCurrHeartbeats (constPrint c)
      stack := stack ++ more
      continue
    let (j, more) ← withCurrHeartbeats (declRecord inside n c)
    seen.modify (·.insert n)
    emit h j
    stack := stack ++ more
  return members.qsort (· < ·)

/-! ## Totalised operations, with their carriers

What an operation gives outside its intended domain can depend on the type it is taken in. A
supremum in a complete lattice (a lattice of σ-algebras, the extended nonnegative reals) always
exists, and in a conditionally complete one (the reals) an empty or unbounded family gets a
default value; division by zero rounds in `ℕ`, gives `0` in a field and `∞` in `ℝ≥0∞`, and has no
exceptional case in a group; every function into a type with one element is integrable. For
each application of such an operation in a statement, its carrier is recorded: a type argument
(or the type of the value) after reducible unfolding, its head constant, and the structure Lean
finds on it that decides the rule. The names are matched by value, so the probe needs no import
of the library that declares them. -/

/-- The operations recorded, each with the structure that decides its rule (`order`: the lattice
instances, `division`: the group instances, `integral`: whether the type has one element, `""`:
none) and where its carrier is: its first argument (`arg`), the type of its value (`value`), or
the type of its last argument (`operand`, for a conversion such as `ENNReal.toReal`). -/
def totalOps : Array (Name × String × String) := #[
  (`iSup, "order", "arg"), (`iInf, "order", "arg"), (`SupSet.sSup, "order", "arg"),
  (`InfSet.sInf, "order", "arg"), (`sSup, "order", "arg"), (`sInf, "order", "arg"),
  (`HDiv.hDiv, "division", "arg"), (`Inv.inv, "division", "arg"), (`tsum, "", "arg"),
  (`MeasureTheory.integral, "integral", "value"), (`MeasureTheory.condExp, "", "value"),
  (`deriv, "", "value"), (`Real.sqrt, "", "value"), (`Real.log, "", "value"),
  (`ENNReal.toReal, "", "operand")]

/-- The most nodes of a statement visited for its totalised operations. -/
def opsNodes : Nat := 50000

/-- `x`, or `d` when it fails, including by running out of heartbeats (a runtime exception,
which `try` does not catch). `x` has a budget of its own. -/
def orDefault (d : α) (x : MetaM α) : MetaM α :=
  tryCatchRuntimeEx (withCurrHeartbeats x) fun _ => pure d

/-- Whether Lean finds an instance of the class `c` at `α` (false also when the search fails). -/
def hasInstance (c : Name) (α : Expr) : MetaM Bool :=
  orDefault false do return (← synthInstance? (← mkAppM c #[α])).isSome

/-- `complete` when Lean finds `CompleteLattice α`, `conditional` when it finds only
`ConditionallyCompleteLattice α`, `unknown` otherwise (also when the search fails). -/
def latticeOf (α : Expr) : MetaM String := do
  if ← hasInstance `CompleteLattice α then return "complete"
  if ← hasInstance `ConditionallyCompleteLattice α then return "conditional"
  return "unknown"

/-- `group` when Lean finds `Group α`, `group-with-zero` when it finds `GroupWithZero α` (a
field, a division ring), `unknown` otherwise (also when the search fails). -/
def algebraOf (α : Expr) : MetaM String := do
  if ← hasInstance `Group α then return "group"
  if ← hasInstance `GroupWithZero α then return "group-with-zero"
  return "unknown"

/-- The structure on `α` that decides the rule of an operation of kind `kind`. -/
def structureJson (kind : String) (α : Expr) : MetaM (List (String × Json)) := do
  match kind with
  | "order" => return [("lattice", Json.str (← latticeOf α))]
  | "division" => return [("algebra", Json.str (← algebraOf α))]
  | "integral" => return [("subsingleton", Json.bool (← hasInstance `Subsingleton α))]
  | _ => return []

/-- The record of a carrier for an operation of kind `kind`, computed once per walk. -/
def carrierJson (kind : String) (α : Expr)
    (cache : IO.Ref (Array ((String × Expr) × List (String × Json)))) :
    MetaM (List (String × Json)) := do
  if let some (_, j) := (← cache.get).find? (·.1 == (kind, α)) then return j
  let r ← orDefault α (whnfR α)
  let head := match r.getAppFn with
    | .const h _ => h.toString
    | _ => ""
  let carrier ← orDefault "" (toString <$> ppExpr α)
  let j := [("carrier", Json.str carrier), ("carrier_head", Json.str head)] ++
    (← orDefault [] (structureJson kind α))
  cache.modify (·.push ((kind, α), j))
  return j

/-- The state of one walk: the applications found (each with the positions it was met at), the
nodes left, the carriers read and the subterms already visited, with the application found at
each (a statement shares subterms, which a walk would otherwise repeat). -/
structure OpsWalk where
  inside : Name → Bool
  out : IO.Ref (Array (List (String × Json) × Array String))
  budget : IO.Ref Nat
  cache : IO.Ref (Array ((String × Expr) × List (String × Json)))
  seen : IO.Ref (Std.HashMap Expr (Option Nat))

/-- The local variables and hypotheses an application `e` depends on, in the order of the local
context: those it mentions and those their types mention, with each local hypothesis (a
declaration whose type is a proposition) whose type mentions one of them, and what its type
mentions. Another variable of the statement, and a hypothesis about it only, are left out. -/
def occurrenceScope (e : Expr) : MetaM (Array Expr) := do
  let decls := (← getLCtx).foldl (init := #[]) fun (acc : Array LocalDecl) d =>
    if d.isImplementationDetail then acc else acc.push d
  -- `need` closed under the types of what it marks (a type mentions only earlier ones)
  let close (need : Array Bool) : Array Bool := Id.run do
    let mut need := need
    for k in [0:decls.size] do
      let i := decls.size - 1 - k
      if need[i]! then
        for j in [0:i] do
          if !need[j]! && decls[i]!.type.containsFVar decls[j]!.fvarId then
            need := need.set! j true
    return need
  let need := close (decls.map fun d => e.containsFVar d.fvarId)
  let mut more := need
  for i in [0:decls.size] do
    let d := decls[i]!
    if need[i]! then continue
    let about := (List.range i).any fun j => need[j]! && d.type.containsFVar decls[j]!.fvarId
    if about && (← orDefault false (isProp d.type)) then more := more.set! i true
  let need := close more
  return (decls.zip need).filterMap fun (d, n) => if n then some d.toExpr else none

/-- The canonical serialisation of the application `e` in its scope (`occurrenceScope`), with
proofs erased, the names of the variables of that scope that are not hypotheses (the
serialisation omits names, and `⨆ i, f i` and `⨆ i, g i` differ only in them), and the
project's constants it uses: what identifies one occurrence of an operation, whatever happens
elsewhere in the statement. -/
def occurrenceIdentity (e : Expr) (inside : Name → Bool) : MetaM (List (String × Json)) :=
  orDefault [] do
    let xs ← occurrenceScope e
    let mut vars : Array String := #[]
    for x in xs do
      unless ← orDefault false (isProp (← inferType x)) do
        vars := vars.push (← x.fvarId!.getUserName).eraseMacroScopes.toString
    let t ← erase (← mkLambdaFVars xs e)
    let used := (t.getUsedConstants.filter inside).map toString
    return [("canon", Json.str (canonString t none)), ("vars", toJson vars),
      ("uses", toJson (used.qsort (· < ·)))]

/-! ## Side conditions of an application

The condition an operation's rule needs at one application, and whether the statement supplies
it: a hypothesis in scope (a premise of the chain of quantifiers and implications the application
is in, or of an enclosing binder), possibly quantified over data and specialised, or inside a
conjunction; or a property its types carry. The condition must be about the same family, set,
function, measure or value, under the same binders, up to unfolding instances. A premise that
negates the condition refutes it. Nothing found leaves it unresolved: a failed search says
nothing about whether the condition holds. A condition holding almost everywhere is not matched
by one holding everywhere, nor the reverse. -/

/-- Whether the proposition `h`, or a conjunct of it, or its conclusion after its universally
quantified data variables are replaced by unknowns, satisfies `test` (which unifies what it
compares). A quantified premise with a hypothesis of its own is conditional and is not used. -/
partial def premiseSatisfies (h : Expr) (test : Expr → MetaM Bool) (depth : Nat := 4) :
    MetaM Bool := do
  let h := (← instantiateMVars h).consumeMData
  if ← orDefault false (test h) then return true
  if depth == 0 then return false
  if h.isAppOfArity `And 2 then
    if ← premiseSatisfies h.appFn!.appArg! test (depth - 1) then return true
    return ← premiseSatisfies h.appArg! test (depth - 1)
  if h.isForall then
    let (ms, _, body) ← forallMetaTelescope h
    for m in ms do
      if ← orDefault true (isProp (← inferType m)) then return false
    return ← premiseSatisfies body test (depth - 1)
  return false

/-- Whether `a` and `b` are the same term, up to unfolding instances; unknowns in either may be
assigned. -/
def sameTerm (a b : Expr) : MetaM Bool :=
  withTransparency .instances (isDefEq a b)

/-- `test` applied to the proposition `p` when it is `¬ q`, to `q`. -/
def negationOf (test : Expr → MetaM Bool) (p : Expr) : MetaM Bool := do
  let p := p.consumeMData
  if p.isAppOfArity `Not 1 then test p.appArg!.consumeMData else return false

/-- A condition: its name, what establishes it in a premise and what refutes it. -/
structure Condition where
  name : String
  holds : Expr → MetaM Bool
  fails : Expr → MetaM Bool

/-- Whether `e` is `⊤`. -/
def isTop (e : Expr) : Bool := e.consumeMData.isAppOf `Top.top

/-- The conditions of the rule of `c` at an application with arguments `args`: a supremum or
infimum in a conditionally complete type needs its family (or set) bounded on that side and
nonempty; a Bochner integral needs its function integrable for its measure; `ENNReal.toReal x`
needs `x` finite. -/
def conditionsOf (c : Name) (args : Array Expr) : List Condition :=
  let bound (above : Bool) (s : Expr) (range : Bool) : Condition :=
    let cls := if above then `BddAbove else `BddBelow
    let isIt (p : Expr) : MetaM Bool := do
      let p := p.consumeMData
      unless p.isAppOf cls && p.getAppNumArgs ≥ 1 do return false
      let t := p.appArg!.consumeMData
      if range then
        unless t.isAppOf `Set.range && t.getAppNumArgs ≥ 1 do return false
        sameTerm t.appArg! s
      else sameTerm t s
    { name := if above then "bounded-above" else "bounded-below", holds := isIt,
      fails := negationOf isIt }
  let nonemptyType (ι : Expr) : Condition :=
    let isIt (p : Expr) : MetaM Bool := do
      let p := p.consumeMData
      unless p.isAppOfArity `Nonempty 1 do return false
      sameTerm p.appArg! ι
    { name := "nonempty-index", holds := isIt, fails := negationOf isIt }
  let nonemptySet (s : Expr) : Condition :=
    let isIt (p : Expr) : MetaM Bool := do
      let p := p.consumeMData
      unless p.isAppOf `Set.Nonempty && p.getAppNumArgs ≥ 1 do return false
      sameTerm p.appArg! s
    { name := "nonempty-set", holds := isIt, fails := negationOf isIt }
  match c with
  | `iSup | `iInf =>
    if args.size < 4 then [] else
      [bound (c == `iSup) args[3]! true, nonemptyType args[1]!]
  | `sSup | `sInf | `SupSet.sSup | `InfSet.sInf =>
    if args.size < 3 then [] else
      let above := c == `sSup || c == `SupSet.sSup
      [bound above args[2]! false, nonemptySet args[2]!]
  | `MeasureTheory.integral =>
    if args.size < 2 then [] else
      let μ := args[args.size - 2]!
      let f := args[args.size - 1]!
      let isIt (p : Expr) : MetaM Bool := do
        let p := p.consumeMData
        let n := p.getAppNumArgs
        if p.isAppOf `MeasureTheory.Integrable && n ≥ 2 then
          let a := p.getAppArgs
          return (← sameTerm a[n - 2]! f) && (← sameTerm a[n - 1]! μ)
        -- `IntegrableOn f s ν` is integrability for the restriction of `ν` to `s`.
        if p.isAppOf `MeasureTheory.IntegrableOn && n ≥ 3 then
          let a := p.getAppArgs
          let m := μ.consumeMData
          unless m.isAppOf `MeasureTheory.Measure.restrict && m.getAppNumArgs ≥ 2 do
            return false
          let b := m.getAppArgs
          let k := b.size
          return (← sameTerm a[n - 3]! f) && (← sameTerm a[n - 2]! b[k - 1]!) &&
            (← sameTerm a[n - 1]! b[k - 2]!)
        return false
      [{ name := "integrable", holds := isIt, fails := negationOf isIt }]
  | `ENNReal.toReal =>
    if args.size < 1 then [] else
      let x := args.back!
      let holds (p : Expr) : MetaM Bool := do
        let p := p.consumeMData
        if p.isAppOfArity `Ne 3 && isTop p.appArg! then return ← sameTerm p.appFn!.appArg! x
        if p.isAppOfArity `LT.lt 4 && isTop p.appArg! then
          return ← sameTerm p.appFn!.appArg! x
        if p.isAppOfArity `Not 1 then
          let q := p.appArg!.consumeMData
          if q.isAppOfArity `Eq 3 && isTop q.appArg! then return ← sameTerm q.appFn!.appArg! x
        return false
      let fails (p : Expr) : MetaM Bool := do
        let p := p.consumeMData
        if p.isAppOfArity `Eq 3 && isTop p.appArg! then return ← sameTerm p.appFn!.appArg! x
        return false
      [{ name := "finite", holds, fails }]
  | _ => []

/-- A property the types or the form of the application carry that gives the condition `name`,
in words, or none: a family indexed by a proposition has at most one value, so it is bounded; a
type with a top (bottom) element bounds every family above (below); Lean finds `Nonempty ι`; a
value `ENNReal.ofReal r` or `ENNReal.ofNNReal r` is finite. -/
def carried (c : Name) (args : Array Expr) (name : String) : MetaM (Option String) := do
  match c, name with
  | `iSup, "bounded-above" | `iInf, "bounded-below" =>
    if ← orDefault false (isProp args[1]!) then
      return some "the family is indexed by a proposition, so it has at most one value"
    let cls := if name == "bounded-above" then `OrderTop else `OrderBot
    if ← hasInstance cls args[0]! then
      return some s!"the type has a {if cls == `OrderTop then "top" else "bottom"} element"
    return none
  | _, "bounded-above" =>
    if ← hasInstance `OrderTop args[0]! then return some "the type has a top element"
    return none
  | _, "bounded-below" =>
    if ← hasInstance `OrderBot args[0]! then return some "the type has a bottom element"
    return none
  | _, "nonempty-index" =>
    if ← hasInstance `Nonempty args[1]! then
      return some s!"Lean finds Nonempty {← orDefault "?" (toString <$> ppExpr args[1]!)}"
    return none
  | `ENNReal.toReal, "finite" =>
    let x := args.back!.consumeMData
    if x.isAppOf `ENNReal.ofReal || x.isAppOf `ENNReal.ofNNReal then
      return some "the value is a real number taken into ℝ≥0∞, which is finite"
    return none
  | _, _ => return none

/-- The conditions of the rule at the application of `c` with arguments `args` (for a supremum
or infimum, only in a conditionally complete type; for an integral, only when its type has more
than one element), each `established` (by a hypothesis, cited with its statement and its name,
empty when Lean named it, or by a property the types carry), `refuted` (by a hypothesis), or
`unresolved`. -/
def conditionsJson (c : Name) (args : Array Expr) (carrier : List (String × Json)) :
    MetaM (List (String × Json)) := do
  match carrier.lookup "lattice" with
  | some (.str "conditional") | none => pure ()
  | _ => return []
  if let some (.bool true) := carrier.lookup "subsingleton" then return []
  let conds := conditionsOf c args
  if conds.isEmpty then return []
  let hyps := (← getLCtx).foldl (init := #[]) fun (acc : Array LocalDecl) d =>
    if d.isImplementationDetail then acc else acc.push d
  let mut out : Array Json := #[]
  for cond in conds do
    let mut found : Option Json := none
    for d in hyps do
      unless ← orDefault false (isProp d.type) do continue
      let st ← if ← orDefault false (withNewMCtxDepth (premiseSatisfies d.type cond.holds)) then
          pure "established"
        else if ← orDefault false (withNewMCtxDepth (premiseSatisfies d.type cond.fails)) then
          pure "refuted"
        else pure ""
      if st != "" then
        found := some (Json.mkObj [("condition", Json.str cond.name), ("state", Json.str st),
          ("by", "premise"),
          ("premise", Json.str (if d.userName.hasMacroScopes then "" else d.userName.toString)),
          ("statement", Json.str (← orDefault "" (toString <$> ppExpr d.type)))])
        break
    if found.isNone then
      if let some why ← orDefault none (carried c args cond.name) then
        found := some (Json.mkObj [("condition", Json.str cond.name),
          ("state", "established"), ("by", "type"), ("statement", Json.str why)])
    out := out.push (found.getD (Json.mkObj [("condition", Json.str cond.name),
      ("state", "unresolved")]))
  return [("conditions", Json.arr out)]

/-- Record the application `e` of the operation `c`, with arguments `args`, at position `pos`;
its index among the applications found, or none when `c` is not recorded. The carrier is the
first argument or, for an operation whose type is fixed by its arguments, the type of the value
once every argument is supplied (a value that is a function is read at its result). -/
def opsRecord (e : Expr) (c : Name) (args : Array Expr) (pos : SubExpr.Pos) (w : OpsWalk) :
    MetaM (Option Nat) := do
  let some (_, kind, where_) := totalOps.find? (·.1 == c) | return none
  if where_ != "value" && args.size == 0 then return none
  let j ← match where_ with
    | "arg" => carrierJson kind args[0]! w.cache
    | "operand" =>
      orDefault [("carrier", Json.str ""), ("carrier_head", Json.str "")] do
        carrierJson kind (← inferType args.back!) w.cache
    | _ =>
      orDefault [("carrier", Json.str ""), ("carrier_head", Json.str "")] do
        forallTelescope (← inferType e) fun _ ty => carrierJson kind ty w.cache
  let ident ← occurrenceIdentity e w.inside
  let conds ← conditionsJson c args j
  let i := (← w.out.get).size
  w.out.modify (·.push (("const", Json.str c.toString) :: j ++ ident ++ conds, #[toString pos]))
  return some i

/-- The position of the function of an application with `n` arguments at `pos`. -/
def appFnPos : Nat → SubExpr.Pos → SubExpr.Pos
  | 0, pos => pos
  | n + 1, pos => appFnPos n pos.pushAppFn

mutual

/-- Visit `e`, at position `pos` of the proposition (the positions of its printed sub-terms).
A subterm met again adds its position to the application it is, if any; the applications
inside it are listed at the positions they were first met. -/
partial def opsVisit (e : Expr) (pos : SubExpr.Pos) (w : OpsWalk) : MetaM Unit := do
  if (← w.budget.get) == 0 then return
  if let some found := (← w.seen.get)[e]? then
    if let some i := found then
      w.out.modify fun out => out.modify i fun (j, at_) => (j, at_.push (toString pos))
    return
  w.seen.modify (·.insert e none)
  w.budget.modify (· - 1)
  let note (i : Option Nat) : MetaM Unit := if i.isSome then w.seen.modify (·.insert e i) else pure ()
  match e with
  | .forallE .. => opsForall e pos #[] w
  | .lam n t b bi =>
    opsVisit t pos.pushBindingDomain w
    withLocalDecl n bi t fun x => opsVisit (b.instantiate1 x) pos.pushBindingBody w
  | .letE n t v b _ =>
    opsVisit t pos.pushLetVarType w
    opsVisit v pos.pushLetValue w
    withLetDecl n t v fun x => opsVisit (b.instantiate1 x) pos.pushLetBody w
  | .mdata _ b => opsVisit b pos w
  | .proj _ _ b => opsVisit b pos.pushProj w
  | .const c _ => note (← opsRecord e c #[] pos w)
  | .app .. =>
    let f := e.getAppFn
    let args := e.getAppArgs
    if let .const c _ := f then
      note (← opsRecord e c args pos w)
    else
      opsVisit f (appFnPos args.size pos) w
    for h : i in [0:args.size] do
      opsVisit args[i] (pos.pushNaryArg args.size i) w
  | _ => pure ()

/-- Visit a chain of universal quantifiers and implications with all its binders in scope, so
that an application in one of its domains or in its body sees every premise of the chain (its
domains are visited first, in order, then its body, as one binder at a time would). -/
partial def opsForall (e : Expr) (pos : SubExpr.Pos) (domains : Array (Expr × SubExpr.Pos))
    (w : OpsWalk) : MetaM Unit := do
  match e with
  | .forallE n t b bi =>
    withLocalDecl n bi t fun x =>
      opsForall (b.instantiate1 x) pos.pushBindingBody (domains.push (t, pos.pushBindingDomain)) w
  | _ =>
    for (t, p) in domains do
      opsVisit t p w
    opsVisit e pos w
end

/-- At most this many positions of a statement's applications are printed (`subtermAt`). -/
def maxSubterms : Nat := 512

/-- The sub-term of `e` at `p`, printed in the context of the binders around it with the instance
arguments `whole` (the statement's) says (`text`, at most 2000 characters), and the nearest binder or hypothesis around it (`within`): the last on the way
from the root to `p` whose scope holds the sub-term (a variable bound by `∀`, `∃`, `fun` or
`let`: `part` `scope`) or whose statement holds it (a hypothesis, an instance, a variable's type:
`part` `type`), with its `kind`, its identity (`id`, as the statement's binders name it) and its
`name` (null when Lean made it up). What follows a hypothesis or an instance is not inside it.
Display only. -/
partial def subtermAt (e : Expr) (p : SubExpr.Pos) (whole : Option Shown := none) :
    MetaM (List (String × Json)) :=
  go e p.toArray.toList .root none false
where
  near (kind part : String) (n : Name) (pos : SubExpr.Pos) : Option Json :=
    some (Json.mkObj [("kind", Json.str kind), ("part", Json.str part),
      ("id", Json.str (toString pos)),
      ("name", if n.hasMacroScopes || n.isAnonymous then Json.null else Json.str n.toString)])
  /-- `e` at `pos`, the rest of the path `path`; `isExists` when `e` is the predicate of `∃`. -/
  go (e : Expr) (path : List Nat) (pos : SubExpr.Pos) (within : Option Json) (isExists : Bool) :
      MetaM (List (String × Json)) := do
    let e := e.consumeMData
    match path with
    | [] =>
      let text ← withOptions (·.setBool `pp.funBinderTypes true)
        (ppShown e ((Shown.part whole p).getD {}))
      let text := toString text
      let text := if text.length > 2000 then prefixOf text 2000 ++ " …" else text
      return [("text", Json.str text)] ++ (match within with | some j => [("within", j)] | none => [])
    | c :: rest =>
      match e, c with
      | .app f _, 0 => go f rest (pos.push 0) within false
      | .app f a, 1 => go a rest (pos.push 1) within (f.isAppOfArity ``Exists 1)
      | .forallE n t _ bi, 0 => do
        let prop ← isProp t
        let kind := if bi.isInstImplicit then "instance" else if prop then "hypothesis" else "forall"
        go t rest (pos.push 0) (near kind "type" n pos) false
      | .forallE n t b bi, 1 => do
        let assumed := bi.isInstImplicit || (← isProp t)
        withLocalDecl n bi t fun x =>
          go (b.instantiate1 x) rest (pos.push 1) (if assumed then within else near "forall" "scope" n pos) false
      | .lam n t _ _, 0 => go t rest (pos.push 0) (near (if isExists then "exists" else "fun") "type" n pos) false
      | .lam n t b bi, 1 =>
        withLocalDecl n bi t fun x =>
          go (b.instantiate1 x) rest (pos.push 1) (near (if isExists then "exists" else "fun") "scope" n pos) false
      | .letE n t _ _ _, 0 => go t rest (pos.push 0) (near "let" "type" n pos) false
      | .letE _ _ v _ _, 1 => go v rest (pos.push 1) within false
      | .letE n t v b _, 2 =>
        withLetDecl n t v fun x => go (b.instantiate1 x) rest (pos.push 2) (near "let" "scope" n pos) false
      | .proj _ _ b, 0 => go b rest (pos.push 0) within false
      | _, _ => return []

/-- Each application of a totalised operation in `e`, with its carrier and the positions it
occurs at in `e` (`at`, as the printed sub-terms name them), each with the sub-term there and
the binder or hypothesis around it (`subterms`, `subtermAt`; a position past the first
`maxSubterms`, or one that fails to print, has `at` only). `complete: false` when some
applications may be missing, with the reason in `stopped`: the walk reached its limit of nodes
(`nodes`), or failed, for example by running out of heartbeats (`error`). -/
def orderOpsJson (e : Expr) (inside : Name → Bool) (whole : Option Shown := none) :
    MetaM Json := do
  let w : OpsWalk := { inside, out := ← IO.mkRef #[], budget := ← IO.mkRef opsNodes,
                       cache := ← IO.mkRef #[], seen := ← IO.mkRef {} }
  let finished ← orDefault false do
    opsVisit e .root w
    return true
  let left ← w.budget.get
  let stopped := if !finished then "error" else if left == 0 then "nodes" else ""
  let printed ← IO.mkRef 0
  let occ ← (← w.out.get).mapM fun (j, at_) => do
    let subs ← at_.mapM fun s => do
      let n ← printed.modifyGet fun k => (k, k + 1)
      let fields ← match SubExpr.Pos.fromString? s with
        | .ok p => if n < maxSubterms then orDefault [] (subtermAt e p whole) else pure []
        | .error _ => pure []
      return Json.mkObj ([("at", Json.str s)] ++ fields)
    return Json.mkObj (j ++ [("at", toJson at_), ("subterms", Json.arr subs)])
  return Json.mkObj ([("occurrences", Json.arr occ), ("complete", stopped == "")] ++
    (if stopped == "" then [] else [("stopped", Json.str stopped)]))

def disallowed (allowed : Array Name) (axs : Array Name) : Array Name :=
  axs.filter (!allowed.contains ·)

def specRecord (h : IO.FS.Handle) (q : Query) (inside : Name → Bool) (seen : IO.Ref NameSet)
    (spec : Name) : MetaM Unit := do
  let env ← getEnv
  let some ci := env.find? spec
    | emit h (Json.mkObj [("record", "spec"), ("name", spec.toString), ("errors", toJson #["missing"])])
  let mut errs : Array String := #[]
  unless ci matches .defnInfo _ do errs := errs.push "not-a-def"
  unless ci.type == .sort .zero do errs := errs.push "type-not-Prop"
  unless inLayer q.specLayer (moduleOf env spec) do errs := errs.push "outside-spec-layer"
  let axs ← collectAxioms spec
  let bad := disallowed (q.allowed_axioms.map (·.toName)) axs
  unless bad.isEmpty do errs := errs.push s!"axioms={bad.toList}"
  let (j, used) ← declRecord inside spec ci
  let whole ← match ci with
    | .defnInfo d => some <$> instancesToShow d.value
    | _ => pure none
  let (binders, concl, tree) ← match ci with
    | .defnInfo d => statementJson inside d.value (whole := whole)
    | _ => pure (#[], Json.null, Json.null)
  let exact ← match ci with
    | .defnInfo d => pure (Json.mkObj (← ppFields d.value #[] .root "" (Shown.part whole .root)))
    | _ => pure Json.null
  let closure ← emitClosure h inside spec used seen
  let direct ← match ci with
    | .defnInfo d => projectConsts inside d.value
    | _ => pure #[]
  let consts := match ci with
    | .defnInfo d => d.value.getUsedConstants.map toString
    | _ => #[]
  let ops ← match ci with
    | .defnInfo d => orderOpsJson d.value inside whole
    | _ => pure Json.null
  emit h (Json.mkObj [("record", "spec"), ("name", spec.toString), ("errors", toJson errs),
    ("axioms", toJson (axs.map toString)), ("decl", j),
    ("binders", Json.arr binders), ("conclusion", concl), ("tree", tree), ("exact", exact),
    ("direct", toJson direct), ("consts", toJson consts), ("order_ops", ops),
    ("closure", toJson closure)])

def levelsMatch (ls : List Level) (params : List Name) : Bool :=
  let ps := ls.filterMap fun l => match l with | .param p => some p | _ => none
  ps.length == ls.length && ps.eraseDups.length == ps.length && ps.length == params.length
    && params.all ps.contains

/-- `e` is the constant `n`, at any universe levels. -/
def isConstOf (e : Expr) (n : Name) : Bool :=
  match e with
  | .const c _ => c == n
  | _ => false

/-- `e` is the conjunction `A₁ ∧ … ∧ Aₙ` of the named propositions in order, nested to the
right as `∧` is written. -/
def conjOf (e : Expr) : List Name → Bool
  | [] => false
  | [a] => isConstOf e a
  | a :: rest => match e with
    | .app (.app (.const ``And []) l) r => isConstOf l a && conjOf r rest
    | _ => false

/-- `ty` is exactly `A₁ → … → Aₙ → S` or `A₁ ∧ … ∧ Aₙ → S`, for the assumed propositions
`assumes` in order and the specification `s`, with no dependent arrow. -/
def assumingType (ty : Expr) (assumes : List Name) (s : Name) (params : List Name) : Bool :=
  !assumes.isEmpty && (curried ty assumes || match ty with
    | .forallE _ d b _ => !b.hasLooseBVars && conjOf d assumes && concl b
    | _ => false)
where
  concl (e : Expr) : Bool := match e with
    | .const c ls => c == s && levelsMatch ls params
    | _ => false
  curried (e : Expr) : List Name → Bool
    | [] => concl e
    | a :: rest => match e with
      | .forallE _ d b _ => !b.hasLooseBVars && isConstOf d a && curried b rest
      | _ => false

/-- `accept`: the type is exactly the specification; `refute`: exactly its negation;
`accept-from`: exactly the specification assuming the propositions `assumes` (`assumingType`);
`witness`: any theorem of the acceptance layer, with the project declarations in the closure of
its type with its proofs erased (the instance it exhibits lives in them). -/
def proofRecord (h : IO.FS.Handle) (q : Query) (inside : Name → Bool) (seen : IO.Ref NameSet)
    (kind : String) (thm : Name) (spec : Option Name) (assumes : List Name := []) :
    MetaM Unit := do
  let env ← getEnv
  let some ci := env.find? thm
    | emit h (Json.mkObj [("record", kind), ("name", thm.toString), ("errors", toJson #["missing"])])
  let mut errs : Array String := #[]
  unless ci matches .thmInfo _ do errs := errs.push "not-a-theorem"
  unless inLayer q.acceptLayer (moduleOf env thm) do
    errs := errs.push "outside-accept-layer"
  match kind, spec with
  | "accept", some s =>
    match ci.type with
    | .const c ls => unless c == s && levelsMatch ls ci.levelParams do errs := errs.push "type-not-spec"
    | _ => errs := errs.push "type-not-spec"
  | "refute", some s =>
    match ci.type with
    | .app (.const ``Not []) (.const c _) => unless c == s do errs := errs.push "type-not-negated-spec"
    | .forallE _ (.const c _) (.const ``False []) _ =>
      unless c == s do errs := errs.push "type-not-negated-spec"
    | _ => errs := errs.push "type-not-negated-spec"
  | "accept-from", some s =>
    unless assumingType ci.type assumes s ci.levelParams do
      errs := errs.push "type-not-assuming-spec"
  | _, _ => pure ()
  let axs ← collectAxioms thm
  let bad := disallowed (q.allowed_axioms.map (·.toName)) axs
  unless bad.isEmpty do errs := errs.push s!"axioms={bad.toList}"
  let ty ← ppJson ci.type
  let closure : List (String × Json) ← if kind == "witness" then
      -- The constants of the statement with its proofs erased, as in every other closure: the
      -- instance a witness exhibits is fixed by the data its statement names, not by the proofs
      -- inside it. If the erasure fails, every constant of the statement is followed.
      let stmt ← tryCatchRuntimeEx (withCurrHeartbeats (erase ci.type)) fun _ => pure ci.type
      pure [("closure", toJson (← emitClosure h inside thm stmt.getUsedConstants seen))]
    else pure []
  let fields : List (String × Json) := [("record", kind), ("name", thm.toString),
    ("spec", match spec with | some s => Json.str s.toString | none => Json.null),
    ("errors", toJson errs), ("axioms", toJson (axs.map toString)),
    ("type", ty), ("module", (moduleOf env thm).toString), ("range", ← rangeJson thm),
    ("sorry", toJson (axs.contains ``sorryAx))]
  let assumed : List (String × Json) := if kind == "accept-from" then
      [("assumes", toJson (assumes.map toString))] else []
  emit h (Json.mkObj (fields ++ assumed ++ closure))

/-- The project constants (`roots`) among `cs` that a reader looks for, other than `self`. -/
def projectNamesJson (roots : Array Name) (env : Environment) (self : Name) (cs : Array Name) :
    Json :=
  Json.arr ((cs.filter fun c => c != self && inScope roots env c && userFacing c).map
    (Json.str ·.toString))

/-- Every user-facing theorem, definition and type declared in the modules of `roots`: name,
kind, module, line, docstring, the complete statement as text, and the project constants its
statement mentions (`uses`) and its value uses (`value_uses`: a proof or a body). -/
def indexRecords (h : IO.FS.Handle) (roots : Array Name) (walk : Name → Bool := fun _ => true) :
    MetaM Unit := do
  let env ← getEnv
  let names := env.header.moduleNames
  for i in [:names.size] do
    let mod := names[i]!
    unless roots.contains mod.getRoot && walk mod do continue
    for n in env.header.moduleData[i]!.constNames do
      unless userFacing n do continue
      let some ci := env.find? n | continue
      let kind := match ci with
        | .thmInfo _ => some "theorem" | .defnInfo _ => some "def"
        | .inductInfo _ => some "inductive" | .opaqueInfo _ => some "opaque"
        | .axiomInfo _ => some "axiom" | _ => none
      let some k := kind | continue
      if k == "def" && (← isInstance n) then continue
      -- Each declaration printed has its own heartbeat budget: a project can hold tens of
      -- thousands, more than one budget prints.
      let ty ← withCurrHeartbeats do
        try pure (toString (← ppExpr ci.type)) catch _ => pure "(not printable)"
      let doc ← findDocString? env n
      let value := match ci with
        | .defnInfo d => d.value.getUsedConstants
        | .thmInfo t => t.value.getUsedConstants
        | .opaqueInfo o => o.value.getUsedConstants
        | _ => #[]
      emit h (Json.mkObj [("record", "index"), ("name", n.toString), ("kind", k),
        ("module", mod.toString), ("range", ← rangeJson n),
        ("doc", match doc with | some d => Json.str d | none => Json.null),
        ("type", ty), ("uses", projectNamesJson roots env n ci.type.getUsedConstants),
        ("value_uses", projectNamesJson roots env n value)])

/-! ## Names in module docstrings -/

def charsToString (s : List Char) : String :=
  s.foldl String.push ""

/-- The parts of `s` between occurrences of `c`. -/
def splitChars (c : Char) (s : List Char) : Array (List Char) :=
  let (done, cur) := s.foldl (fun (acc : Array (List Char) × List Char) x =>
    if x == c then (acc.1.push acc.2.reverse, []) else (acc.1, x :: acc.2)) (#[], [])
  done.push cur.reverse

/-- Whether a backticked piece of a docstring has the shape of a declaration name. -/
def nameLike (s : List Char) : Bool :=
  let ok := fun (c : Char) => c.isAlphanum || c == '_' || c == '\'' || c == '!' || c == '?'
    || c.toNat > 127
  match s with
  | [] => false
  | c :: _ => !c.isDigit && c != '.' && s.getLast? != some '.'
    && (splitChars '.' s).all (fun p => !p.isEmpty && p.all ok)

/-- `s` with its comments and string literals blanked out, its newlines kept. -/
partial def stripComments (out : Array Char) (depth : Nat) (inLine inStr : Bool) :
    List Char → Array Char
  | [] => out
  | c :: r =>
    if c == '\n' then stripComments (out.push '\n') depth false inStr r
    else if inLine then stripComments out depth true inStr r
    else if depth > 0 then
      match c, r with
      | '/', '-' :: r' => stripComments out (depth + 1) false false r'
      | '-', '/' :: r' => stripComments (out.push ' ') (depth - 1) false false r'
      | _, _ => stripComments out depth false false r
    else if inStr then
      match c, r with
      | '\\', '\n' :: r' => stripComments (out.push '\n') 0 false true r'
      | '\\', _ :: r' => stripComments out 0 false true r'
      | '"', _ => stripComments (out.push ' ') 0 false false r
      | _, _ => stripComments out 0 false true r
    else
      match c, r with
      | '-', '-' :: r' => stripComments out 0 true false r'
      | '/', '-' :: r' => stripComments out 1 false false r'
      | '"', _ => stripComments (out.push ' ') 0 false true r
      | '\'', '"' :: '\'' :: r' => stripComments (out.push ' ') 0 false false r'
      | _, _ => stripComments (out.push c) 0 false false r

/-- The words of a line of Lean, with parentheses as words of their own. -/
def words (l : List Char) : List String :=
  let spaced := l.foldr (fun c acc =>
    if c == '(' || c == ')' then ' ' :: c :: ' ' :: acc
    else if c.isWhitespace then ' ' :: acc else c :: acc) []
  ((splitChars ' ' spaced).filter (!·.isEmpty)).toList.map charsToString

/-- Runs `x` as if inside namespace `ns` with `opens` open, as Lean resolves an identifier
there. -/
def withScope (ns : Name) (opens : List OpenDecl) (x : MetaM α) : MetaM α :=
  withTheReader Core.Context (fun c => { c with currNamespace := ns, openDecls := opens }) x

/-- The words of each line of a source file that holds any, its comments and strings blanked out
and the modifiers before a command dropped. A line indented beyond an `open` command that holds
only names and the command's own words continues the command, as Lean reads it, and is joined
to it. -/
def sourceLines (src : String) : Array (List String) := Id.run do
  let mut out : Array (List String) := #[]
  let mut openCol : Option Nat := none
  for l in splitChars '\n' (stripComments #[] 0 false false src.toList).toList do
    let ws := (words l).dropWhile (fun w => w ∈ ["noncomputable", "public", "private"]
      || "@[".toList.isPrefixOf w.toList)
    if ws.isEmpty then continue
    let col := (l.takeWhile Char.isWhitespace).length
    if let some c := openCol then
      let ok := fun (w : String) =>
        w ∈ ["(", ")", "hiding", "renaming", "→", "->", "in", "scoped"] || nameLike w.toList
      if col > c && ws.all ok then
        out := out.pop.push (out.back! ++ ws)
        continue
    openCol := if ws.head? == some "open" then some col else none
    out := out.push ws
  return out

/-- The namespaces a source file enters (`namespace`) and what its `open` commands open,
each resolved where the command stands. Every `open` is kept to the end of the file, as a
docstring at the top of a file names what the file goes on to open; an `open … in`, which
opens for one command, counts too, but a later `open` is not resolved through it. -/
def fileScopes (src : String) : MetaM (Array Name × List OpenDecl) := do
  let mut stack : Array Name := #[]
  let mut spaces : Array Name := #[]
  let mut opens : List OpenDecl := []
  let mut once : List OpenDecl := []
  for ws in sourceLines src do
    let cur := stack.back?.getD .anonymous
    match ws with
    | "namespace" :: n :: _ =>
      let mut ns := cur
      for c in n.toName.components do
        ns := ns ++ c
        stack := stack.push ns
        unless spaces.contains ns do spaces := spaces.push ns
    | "section" :: _ => stack := stack.push cur
    | "end" :: rest =>
      let k := match rest with | n :: _ => max 1 n.toName.components.length | [] => 1
      stack := stack.extract 0 (stack.size - k)
    | "open" :: all =>
      let rest := (all.takeWhile (· != "in")).filter (· != "scoped")
      let resolve := fun (n : String) => do
        try withScope cur opens (resolveNamespaceCore n.toName (allowEmpty := true))
        catch _ => pure []
      let mut i := 0
      let mut last : List Name := []
      let mut added : List OpenDecl := []
      while i < rest.length do
        let w := rest[i]!
        if w == "(" then
          i := i + 1
          while i < rest.length && rest[i]! != ")" do
            for ns in last do
              added := .explicit rest[i]!.toName (ns ++ rest[i]!.toName) :: added
            i := i + 1
          last := []
        else if w == "hiding" then
          let exs := (rest.drop (i + 1)).map String.toName
          added := last.map (.simple · exs) ++ added
          last := []
          i := rest.length
        else if w == "renaming" || w == ")" then
          i := rest.length
        else
          added := last.map (.simple · []) ++ added
          last ← resolve w
          i := i + 1
      added := last.map (.simple · []) ++ added
      if all.contains "in" then once := once ++ added.reverse
      else opens := opens ++ added.reverse
    | _ => pure ()
  return (spaces, opens ++ once)

/-- Every backticked name in the docstrings of the modules of `roots` that resolves to no
constant: its module, its line, the heading it is under, whether it begins a list item, and
what it is instead (`kind`: a `module`, a `namespace`, or `none`, with its `full` name). A name
is resolved as Lean resolves an identifier, inside each namespace the module's file enters or
declares into and with every namespace its file opens (`scopes`). A module or namespace written
in full is not reported: only a shorter name that reaches one through the file's namespaces. -/
def moduleDocRecords (h : IO.FS.Handle) (roots : Array Name)
    (walk : Name → Bool := fun _ => true) : MetaM Unit := do
  let env ← getEnv
  let names := env.header.moduleNames
  for i in [:names.size] do
    let mod := names[i]!
    unless roots.contains mod.getRoot && walk mod do continue
    let some docs := getModuleDoc? env mod | continue
    if docs.isEmpty then continue
    let mut declared : NameSet := {}
    let mut spaces : Array Name := #[]
    for c in env.header.moduleData[i]!.constNames do
      let u := privateToUserName c
      declared := declared.insert u
      let mut p := u.getPrefix
      while !p.isAnonymous do
        unless spaces.contains p do spaces := spaces.push p
        p := p.getPrefix
    -- The source is read from the project the probe runs in: at the module's place in its
    -- folder, else in a source folder Lake gives (`LEAN_SRC_PATH`, which holds each library's
    -- `srcDir`). A module whose file is found in neither is resolved with the namespaces it
    -- declares into only.
    let rel := (System.mkFilePath (mod.components.map (·.toString))).addExtension "lean"
    let dirs := ("." : System.FilePath) ::
      ((← IO.getEnv "LEAN_SRC_PATH").map System.SearchPath.parse |>.getD [])
    let file? ← dirs.findM? fun d => (d / rel).pathExists
    let (entered, opens) ← match file? with
      | some d => try fileScopes (← IO.FS.readFile (d / rel)) catch _ => pure (#[], [])
      | none => pure (#[], [])
    for ns in entered do
      unless spaces.contains ns do spaces := spaces.push ns
    let scopes := #[Name.anonymous] ++ spaces
    let scopesJson := Json.arr ((spaces ++ (opens.filterMap fun
      | .simple ns _ => some ns | _ => none).toArray).map (Json.str ·.toString))
    let constant := fun (n : Name) => do
      for ns in scopes do
        -- A private declaration of the module, or a protected one, named inside its
        -- namespace.
        if env.contains (ns ++ n) || declared.contains (ns ++ n) then return true
      for ns in scopes do
        let rs ← try withScope ns opens (resolveGlobalName n) catch _ => pure []
        if rs.any (·.2.isEmpty) then return true
      return false
    let other := fun (n : Name) => do
      for ns in scopes do
        if (env.getModuleIdx? (ns ++ n)).isSome then return some ("module", ns ++ n)
      for ns in scopes do
        let r ← try withScope ns opens (resolveNamespaceCore n (allowEmpty := true))
          catch _ => pure []
        if let some full := r.head? then return some ("namespace", full)
      return (none : Option (String × Name))
    for d in docs do
      let mut heading : List Char := []
      let mut fence := false
      -- Lean stores the text without its leading whitespace, so its first line is counted back
      -- from the closing `-/`.
      let mut line := d.declarationRange.endPos.line - (d.doc.toList.filter (· == '\n')).length
      for l in splitChars '\n' d.doc.toList do
        let t := l.dropWhile Char.isWhitespace
        if "```".toList.isPrefixOf t then
          fence := !fence
        else if !fence then
          if t.head? == some '#' then
            heading := (t.dropWhile (· == '#')).dropWhile Char.isWhitespace
          let item := t.length ≥ 2 && ['*', '-', '+'].contains t[0]! && t[1]! == ' '
          let parts := splitChars '`' l
          let mut k := 1
          while k + 1 < parts.size do
            let tok := parts[k]!
            if nameLike tok then
              let n := (splitChars '.' tok).foldl (fun n p => Name.str n (charsToString p))
                .anonymous
              let inFull := (env.getModuleIdx? n).isSome || env.isNamespace n
              unless inFull || (← constant n) do
                let what ← other n
                emit h (Json.mkObj [("record", "moddoc"), ("module", mod.toString),
                  ("line", toJson line), ("name", Json.str (charsToString tok)),
                  ("heading", Json.str (charsToString heading)),
                  ("item_lead", toJson (item && k == 1)),
                  ("kind", Json.str (what.map (·.1) |>.getD "none")),
                  ("full", Json.str ((what.map (·.2)).getD n).toString),
                  ("scopes", scopesJson)])
            k := k + 2
        line := line + 1

/-! ## Names cited in review text -/

/-- Whether the components of `n` are the last components of `u`. -/
partial def isNameSuffix (n u : Name) : Bool :=
  match n, u with
  | .anonymous, _ => true
  | .str p s, .str q t => s == t && isNameSuffix p q
  | .num p i, .num q j => i == j && isNameSuffix p q
  | _, _ => false

/-- The names of `names` (dotted, as written) that nothing in the environment resolves: no
declaration, namespace or module has the name, and no declaration or namespace has it as its
last components (`bar_eq_span` for `Foo.bar_eq_span`). -/
def namesRecord (h : IO.FS.Handle) (names : Array String) : MetaM Unit := do
  let env ← getEnv
  let mut pending : Array (String × Name) := #[]
  for s in names do
    let n := (splitChars '.' s.toList).foldl (fun n p => Name.str n (charsToString p)) .anonymous
    unless env.contains n || env.isNamespace n || (env.getModuleIdx? n).isSome do
      pending := pending.push (s, n)
  let mut lasts : NameSet := {}
  for (_, n) in pending do
    if let .str _ t := n then lasts := lasts.insert (Name.mkSimple t)
  let mut found : NameSet := {}
  for md in env.header.moduleData do
    for c in md.constNames do
      let mut u := privateToUserName c
      while !u.isAnonymous do
        if let .str _ t := u then
          if lasts.contains (Name.mkSimple t) then
            for (_, n) in pending do
              if isNameSuffix n u then found := found.insert n
        u := u.getPrefix
  let unresolved := pending.filter (fun (_, n) => !found.contains n) |>.map (·.1)
  emit h (Json.mkObj [("record", "names"), ("checked", toJson names),
    ("unresolved", toJson unresolved)])

/-- A theorem of a link: its statement as a tree like a specification's, and its axioms. -/
def linkRecord (h : IO.FS.Handle) (q : Query) (inside : Name → Bool) (seen : IO.Ref NameSet)
    (n : Name) : MetaM Unit := do
  let env ← getEnv
  let some ci := env.find? n
    | emit h (Json.mkObj [("record", "link"), ("name", n.toString), ("errors", toJson #["missing"])])
  -- A theorem whose type is a closed proposition (a locked statement) shows that proposition.
  let stmt ← match ci.type with
    | .const c _ => match env.find? c with
      | some (.defnInfo d) => if d.type == .sort .zero then pure d.value else pure ci.type
      | _ => pure ci.type
    | _ => pure ci.type
  let whole ← instancesToShow stmt
  let (binders, concl, tree) ← statementJson inside stmt (whole := some whole)
  let exact := Json.mkObj (← ppFields stmt #[] .root "" (Shown.part (some whole) .root))
  let axs ← collectAxioms n
  let bad := disallowed (q.allowed_axioms.map (·.toName)) axs
  let (j, used) ← declRecord inside n ci
  let closure ← emitClosure h inside n used seen
  emit h (Json.mkObj [("record", "link"), ("name", n.toString), ("kind", kindOf ci),
    ("errors", toJson (if bad.isEmpty then #[] else #[s!"axioms={bad.toList}"])),
    ("axioms", toJson (axs.map toString)), ("sorry", toJson (axs.contains ``sorryAx)),
    ("decl", j), ("binders", Json.arr binders), ("conclusion", concl), ("tree", tree),
    ("exact", exact), ("closure", toJson closure)])

/-! ## Dependencies, proofs included

The closures above erase proofs, so that fingerprints see statements and data only. A `deps`
request answers a different question, what a declaration rests on: the constants its statement
mentions and, kept apart, those its value uses (a theorem's proof, a definition's body), without
erasing anything. It adds records of its own and changes none of the others. -/

/-- The constants a declaration's statement mentions, and those its value uses. -/
def statementAndValueConsts (ci : ConstantInfo) : Array Name × Array Name :=
  let value := match ci with
    | .defnInfo d => d.value.getUsedConstants
    | .thmInfo t => t.value.getUsedConstants
    | .opaqueInfo o => o.value.getUsedConstants
    | .inductInfo i => i.ctors.toArray
    | .ctorInfo c => #[c.induct]
    | _ => #[]
  (ci.type.getUsedConstants, value)

/-- One declaration reached from a `deps` root: what it is, how far from the root, and its own
statement and value dependencies, split into the project's (`inside`) and the rest. -/
def depNode (inside : Name → Bool) (n : Name) (ci : ConstantInfo) (depth : Nat) : MetaM Json := do
  let env ← getEnv
  let (st, va) := statementAndValueConsts ci
  let ours := fun (a : Array Name) => Json.arr ((a.filter inside).map (Json.str ·.toString))
  let others := fun (a : Array Name) =>
    Json.arr ((a.filter (!inside ·)).map (Json.str ·.toString))
  -- Each declaration printed has its own heartbeat budget: a closure can hold thousands.
  let ty ← withCurrHeartbeats do
    try
      let f ← ppExpr ci.type
      pure (toString f)
    catch _ => pure "(not printable)"
  let doc ← findDocString? env n
  return Json.mkObj [("record", "depnode"), ("name", n.toString), ("kind", kindOf ci),
    ("module", (moduleOf env n).toString), ("range", ← rangeJson n),
    ("user_facing", toJson (userFacing n)), ("depth", toJson depth),
    ("doc", match doc with | some d => Json.str d | none => Json.null),
    ("type", if ty.length > 4000 then prefixOf ty 4000 ++ " …" else ty),
    ("statement_uses", ours st), ("value_uses", ours va),
    ("statement_external", others st), ("value_external", others va)]

/-- Every declaration of the project reachable from `root` through statements and values, each
once, at its least distance from the root, then a `deps` record with the root's axioms. -/
def depsRecords (h : IO.FS.Handle) (inside : Name → Bool) (root : Name) : MetaM Unit := do
  let env ← getEnv
  unless env.contains root do
    emit h (Json.mkObj [("record", "deps"), ("name", root.toString), ("errors", toJson #["missing"])])
    return
  let mut seen : NameSet := {}
  let mut queue : Array (Name × Nat) := #[(root, 0)]
  let mut i := 0
  let mut reached := 0
  while i < queue.size do
    let (n, d) := queue[i]!
    i := i + 1
    if seen.contains n then continue
    seen := seen.insert n
    let some ci := env.find? n | continue
    unless n == root || inside n do continue
    emit h (← depNode inside n ci d)
    reached := reached + 1
    let (st, va) := statementAndValueConsts ci
    for c in st ++ va do
      unless seen.contains c do
        if inside c then queue := queue.push (c, d + 1)
  let axs ← collectAxioms root
  emit h (Json.mkObj [("record", "deps"), ("name", root.toString), ("errors", Json.arr #[]),
    ("module", (moduleOf env root).toString), ("axioms", toJson (axs.map toString)),
    ("sorry", toJson (axs.contains ``sorryAx)), ("reached", toJson reached)])

/-! ## Facts inside a proof

A `proof-facts` request reads one declaration's value, unerased, for the propositions its proof
establishes along the way: each `have` (or `let` of a proposition), each goal a `show` states, and
each application of a theorem of the project, or of any theorem to a local fact. Each comes with
its type, the local context it holds in (the binders and hypotheses around it, including the case
of a case split it lies in), the hypotheses it needs and its position in the term.

The walk goes through the whole term in the same order whatever is asked, so a fact's index among
the facts it meets is its identity (`f12`), as a local's (`l3`) and a case's (`s1`) are: no page
renumbers them. A request asks for one page: the facts after a given one (`facts_after`), at or
under a term position (`facts_within`), at most `facts_items` of them. Only the page's facts are
printed; the record says which page it is and whether more remain. The walk is bounded in the
nodes it visits, and says when it was cut short. It adds a record of its own and changes no
other. -/

/-- The most nodes of a proof term one request visits, and the most facts it reports. -/
def factsMaxNodes : Nat := 200000
def factsMaxItems : Nat := 200

/-- A binder met on the way into a proof: where it came from and the cases it lies in. -/
structure PFLocal where
  fvar : FVarId
  origin : String
  scope : Array Nat
  ctx : Array Nat
  deriving Inhabited

/-- A fact found in a proof. For an application, `type` is the application itself. -/
structure PFItem where
  /-- Its index among the facts the walk meets. -/
  index : Nat
  kind : String
  name : Name
  type : Expr
  ctx : Array Nat
  scope : Array Nat
  pos : SubExpr.Pos
  uses : Array Nat
  head : Name := .anonymous
  /-- The local a `have` introduces. -/
  bound : Option Nat := none
  deriving Inhabited

structure PFState where
  maxNodes : Nat := factsMaxNodes
  maxItems : Nat := factsMaxItems
  lctx : LocalContext := {}
  locals : Array PFLocal := #[]
  index : Std.HashMap FVarId Nat := {}
  scopes : Array (Name × Nat) := #[]
  items : Array PFItem := #[]
  visited : Nat := 0
  cut : Array String := #[]
  seen : Std.HashSet Expr := {}
  /-- The generated lemmas the proof applies (`_proof_1`, say): parts of it this walk does not
  enter. -/
  aux : Array Name := #[]
  /-- The page asked for: the facts after the one with this index, at or under this position. -/
  after : Option Nat := none
  within : Option String := none
  /-- The facts met so far, on the page or not. -/
  met : Nat := 0
  /-- The facts met at or under `within` (every fact when none), and how many of them lie at or
  before `after`. -/
  selected : Nat := 0
  before : Nat := 0
  /-- Whether a fact of the selection was met once the page was full. -/
  more : Bool := false
  /-- The fact that introduces each `have` local, by the local's index. -/
  binders : Std.HashMap Nat Nat := {}
  /-- For each local a fact of the page introduces, the facts whose proof uses it. -/
  users : Std.HashMap Nat (Array Nat) := {}
  /-- Every `have` and `show` met, with its index and name, on the page or not: the source lines
  are matched against all of them, so a fact is placed the same way on every page. -/
  outline : Array (Nat × String × Name) := #[]

abbrev PFM := StateRefT PFState MetaM

/-- The locals among the free variables of `e`. -/
def pfUses (e : Expr) : PFM (Array Nat) := do
  let idx := (← get).index
  return ((collectFVars {} e).fvarIds.filterMap (idx[·]?)).qsort (· < ·)

/-- Whether a fact at `pos` lies at or under the position `w`, both as positions print
(`/1/0/2`, the root `/`). -/
def pfWithin (w : String) (pos : SubExpr.Pos) : Bool :=
  let p := toString pos
  w == "/" || p == w || p.startsWith (w ++ "/")

/-- Counts a fact the walk meets. A fact of the page is kept, with its type and the locals its
proof uses (`fact`, run only when needed); of any other fact, only whether it uses a local a fact
of the page introduces. -/
def pfRecord (kind : String) (n : Name) (ctx scope : Array Nat) (pos : SubExpr.Pos)
    (fact : Unit → PFM (Expr × Array Nat)) (head : Name := .anonymous)
    (bound : Option Nat := none) : PFM Unit := do
  let s ← get
  let k := s.met
  let inside := match s.within with | some w => pfWithin w pos | none => true
  let past := match s.after with | some a => k > a | none => true
  let keep := inside && past && s.items.size < s.maxItems
  modify fun s => { s with
    met := k + 1,
    selected := if inside then s.selected + 1 else s.selected,
    before := if inside && !past then s.before + 1 else s.before,
    more := s.more || (inside && past && !keep),
    binders := match bound with | some i => s.binders.insert i k | none => s.binders,
    outline := if kind == "application" then s.outline else s.outline.push (k, kind, n) }
  -- A fact that uses a local of the page's facts lies in that local's scope, so `ctx` holds it.
  let watched := ctx.any s.users.contains
  if keep || watched then
    let (ty, uses) ← fact ()
    if watched then
      modify fun s => { s with users := uses.foldl (fun m i =>
        match m[i]? with | some us => m.insert i (us.push k) | none => m) s.users }
    if keep then
      let it : PFItem :=
        { index := k, kind := kind, name := n, type := ty, ctx := ctx, scope := scope,
          pos := pos, uses := uses, head := head, bound := bound }
      modify fun s => { s with items := s.items.push it,
                               users := match bound with
                                 | some i => s.users.insert i #[] | none => s.users }

/-- Runs `k` with a new local `n : t`, kept (with its declaration) for the report. -/
def pfWithLocal (n : Name) (bi : BinderInfo) (t : Expr) (origin : String)
    (ctx scope : Array Nat) (k : Expr → Nat → PFM Unit) : PFM Unit :=
  withLocalDecl n bi t fun x => do
    let d ← x.fvarId!.getDecl
    let i := (← get).locals.size
    let l : PFLocal := { fvar := x.fvarId!, origin := origin, scope := scope, ctx := ctx }
    modify fun s =>
      { s with lctx := s.lctx.addDecl d, locals := s.locals.push l,
               index := s.index.insert x.fvarId! i }
    k x i

/-- Whether `a` is, up to metadata, the local of a fact (a `have` or a `let`). -/
def pfIsFact (fvs : Array Expr) (a : Expr) : PFM Bool := do
  match a.consumeMData with
  | .bvar j =>
    if j < fvs.size then
      let s ← get
      match s.index[fvs[fvs.size - 1 - j]!.fvarId!]? with
      | some i => return s.locals[i]!.origin == "have"
      | none => return false
    else return false
  | _ => return false

/-- Walk a proof term. `fvs` holds the locals of the loose bound variables of `e`, innermost
last; `ctx` their indices; `scope` the cases (an argument of an eliminator) `e` lies in; `stmt`
the binders of the statement still to enter. -/
partial def pfVisit (roots : Array Name) (e : Expr) (fvs : Array Expr) (ctx scope : Array Nat)
    (pos : SubExpr.Pos) (stmt : Nat) : PFM Unit := do
  if !(← get).cut.isEmpty then return
  modify fun s => { s with visited := s.visited + 1 }
  if (← get).visited > (← get).maxNodes then
    modify fun s => { s with cut := s.cut.push "nodes" }
    return
  if !e.hasLooseBVars then
    if (← get).seen.contains e then return
    modify fun s => { s with seen := s.seen.insert e }
  let haveLike (n : Name) (t v b : Expr) (pv pb : SubExpr.Pos) : PFM Unit := do
    let t := t.instantiateRev fvs
    pfVisit roots v fvs ctx scope pv 0
    let prop ← isProp t
    pfWithLocal n .default t (if prop then "have" else "let") ctx scope fun x i => do
      if prop then
        pfRecord "have" n ctx scope pos (fun _ => do return (t, ← pfUses (v.instantiateRev fvs)))
          (bound := some i)
      pfVisit roots b (fvs.push x) (ctx.push i) scope pb 0
  match e with
  | .mdata _ b => pfVisit roots b fvs ctx scope pos stmt
  | .proj _ _ b => pfVisit roots b fvs ctx scope pos.pushProj stmt
  | .lam n t b bi =>
    pfWithLocal n bi (t.instantiateRev fvs) (if stmt > 0 then "statement" else "bound") ctx
      scope fun x i => pfVisit roots b (fvs.push x) (ctx.push i) scope pos.pushBindingBody (stmt - 1)
  | .letE n t v b _ => haveLike n t v b pos.pushLetValue pos.pushLetBody
  | .app .. =>
    let f := e.getAppFn
    let args := e.getAppArgs
    let k := args.size
    if f.isConstOf ``letFun && k == 4 then
      if let .lam n t b _ := args[3]!.consumeMData then
        return ← haveLike n t args[2]! b (pos.pushNaryArg k 2)
          ((pos.pushNaryArg k 3).pushBindingBody)
    if f.isConstOf ``id && k == 2 then
      let t := args[0]!.consumeMData.instantiateRev fvs
      if ← isProp t then
        pfRecord "show" .anonymous ctx scope pos
          (fun _ => do return (t, ← pfUses (args[1]!.instantiateRev fvs)))
    if let .const c _ := f then
      let env ← getEnv
      if let some (.thmInfo _) := env.find? c then
        if userFacing c && (inScope roots env c || (← args.anyM (pfIsFact fvs))) then
          pfRecord "application" c ctx scope pos
            (fun _ => do let a := e.instantiateRev fvs; return (a, ← pfUses a)) c
        else if !userFacing c && inScope roots env c && !(← get).aux.contains c then
          modify fun s => { s with aux := s.aux.push c }
    else
      pfVisit roots f fvs ctx scope (pos.pushNaryFn k) 0
    -- The implicit and instance arguments of a constant (types, motives, instances) hold no
    -- step of the proof: they are not entered, which keeps the walk short on large terms.
    let explicit ← match f with
      | .const c _ => do
        let mut t := (← getConstInfo c).type
        let mut out : Array Bool := #[]
        for _ in [:k] do
          let .forallE _ _ b bi := t | break
          out := out.push bi.isExplicit
          t := b
        pure out
      | _ => pure #[]
    for i in [:k] do
      let a := args[i]!
      let p := pos.pushNaryArg k i
      if !explicit.getD i true then continue
      match f, a.consumeMData with
      | .const c _, .lam .. =>
        -- A function argument of a constant is a case of what it eliminates (a branch of
        -- `dite`, the alternative of `Or.elim`, the witness of `Exists.casesOn`).
        let sid := (← get).scopes.size
        modify fun s => { s with scopes := s.scopes.push (c, i) }
        pfVisit roots a fvs ctx (scope.push sid) p 0
      | _, _ => pfVisit roots a fvs ctx scope p 0
  | _ => pure ()

/-- The locals a fact needs: those its type and its proof mention, and those their types
mention, in order. -/
def pfNeeds (s : PFState) (ty : Expr) (uses : Array Nat) : MetaM (Array Nat) := do
  let mut need : Std.HashSet Nat := {}
  let mut stack := uses ++ ((collectFVars {} ty).fvarIds.filterMap (s.index[·]?))
  while !stack.isEmpty do
    let i := stack.back!
    stack := stack.pop
    if need.contains i then continue
    need := need.insert i
    let t ← inferType (mkFVar s.locals[i]!.fvar)
    stack := stack ++ ((collectFVars {} t).fvarIds.filterMap (s.index[·]?))
  return need.toArray.qsort (· < ·)

/-- The hypotheses of an application's theorem, at the application's arguments: each with the
local that supplies it, when a local does. -/
def pfPremises (s : PFState) (app : Expr) : MetaM (Array Json) := do
  let args := app.getAppArgs
  let mut t ← inferType app.getAppFn
  let mut out : Array Json := #[]
  for i in [:args.size] do
    t ← whnfD t
    let .forallE n d b _ := t | break
    if ← isProp d then
      let by_ := match args[i]!.consumeMData with
        | .fvar f => match s.index[f]? with | some j => Json.str s!"l{j}" | none => Json.null
        | _ => Json.null
      out := out.push (Json.mkObj [("arg", toJson i), ("name", n.eraseMacroScopes.toString),
        ("type", Json.mkObj [("text", Json.str (toString (← ppExpr d)))]), ("supplied_by", by_)])
    t := b.instantiate1 args[i]!
  return out

/-- The local context of the locals `ids` alone, so that a fact prints with the names of its own
context (another case's binder of the same name does not rename it). -/
def pfContext (s : PFState) (ids : Array Nat) : LocalContext :=
  ids.foldl (fun l i => l.addDecl (s.lctx.get! s.locals[i]!.fvar)) {}

/-- A fact's identity as the record gives it. -/
def pfId (k : Nat) : String := s!"f{k}"

def proofFactsRecord (h : IO.FS.Handle) (q : Query) (roots : Array Name) (n : Name)
    (after : Option Nat) (within : Option String) : MetaM Unit := do
  let env ← getEnv
  let some ci := env.find? n
    | emit h (Json.mkObj [("record", "proof-facts"), ("name", n.toString),
        ("errors", toJson #["missing"])])
  let value? := match ci with
    | .thmInfo t => some t.value | .defnInfo d => some d.value | .opaqueInfo o => some o.value
    | _ => none
  let some value := value?
    | emit h (Json.mkObj [("record", "proof-facts"), ("name", n.toString),
        ("kind", kindOf ci), ("errors", toJson #["no-value"])])
  let value ← instantiateMVars value
  let arity := ci.type.getForallBinderNames.length
  let init : PFState := { maxNodes := q.facts_nodes.getD factsMaxNodes,
                          maxItems := q.facts_items.getD factsMaxItems,
                          after := after, within := within }
  let ((), s) ← (pfVisit roots value #[] #[] #[] .root arity).run init
  withLCtx s.lctx (← getLocalInstances) do
    let vars := s.locals.map (·.fvar)
    let mut items : Array Json := #[]
    let mut wanted : Std.HashSet Nat := {}
    for it in s.items do
      -- Each fact is printed with a heartbeat budget of its own.
      let j? ← withCurrHeartbeats <| withLCtx (pfContext s it.ctx) (← getLocalInstances) do
        try
          let ty ← if it.kind == "application" then instantiateMVars (← inferType it.type)
            else pure it.type
          let needs ← pfNeeds s ty it.uses
          let alone ← mkForallFVars (needs.map (mkFVar s.locals[·]!.fvar)) ty
          let premises ← if it.kind == "application" then pfPremises s it.type else pure #[]
          let users := match it.bound with | some i => s.users.getD i #[] | none => #[]
          pure (some (Json.mkObj [("id", Json.str (pfId it.index)), ("kind", Json.str it.kind),
            ("name", if it.name.isAnonymous then Json.null
              else Json.str it.name.eraseMacroScopes.toString),
            ("generated_name", toJson it.name.hasMacroScopes),
            ("head", if it.head.isAnonymous then Json.null else Json.str it.head.toString),
            ("type", ← ppJson ty vars), ("at", Json.str (toString it.pos)),
            ("context", toJson (it.ctx.map (s!"l{·}"))),
            ("uses", toJson (it.uses.map (s!"l{·}"))),
            ("local", match it.bound with | some i => Json.str s!"l{i}" | none => Json.null),
            -- The facts that introduce the locals its proof uses, and the facts whose proof uses
            -- the local it introduces, on any page.
            ("uses_facts", toJson ((it.uses.filterMap (s.binders[·]?)).map pfId)),
            ("used_by", toJson (users.map pfId)),
            ("needs", toJson (needs.map (s!"l{·}"))),
            ("scope", toJson (it.scope.map (s!"s{·}"))),
            ("premises", Json.arr premises),
            ("standalone", Json.mkObj [("text", Json.str (toString (← ppExpr alone)))]),
            ("fact_hash", Json.str (hex ((deepHash alone).run' {})))], it.ctx))
        catch _ => pure none
      if let some (j, ctx) := j? then
        items := items.push j
        for i in ctx do wanted := wanted.insert i
    let mut locals : Array Json := #[]
    let mut scopes : Std.HashSet Nat := {}
    for i in wanted.toArray.qsort (· < ·) do
      let l := s.locals[i]!
      let d := s.lctx.get! l.fvar
      let prop ← isProp d.type
      let role := if d.binderInfo.isInstImplicit then "instance"
        else if prop then "hypothesis" else "variable"
      for sc in l.scope do scopes := scopes.insert sc
      locals := locals.push (Json.mkObj [("id", Json.str s!"l{i}"),
        ("name", Json.str d.userName.eraseMacroScopes.toString),
        ("generated_name", toJson d.userName.hasMacroScopes), ("role", Json.str role),
        ("origin", Json.str l.origin), ("scope", toJson (l.scope.map (s!"s{·}"))),
        ("type", ← withCurrHeartbeats <| withLCtx (pfContext s l.ctx) (← getLocalInstances) do
          ppJson d.type vars)])
    for it in s.items do
      for sc in it.scope do scopes := scopes.insert sc
    let scopesJson := (scopes.toArray.qsort (· < ·)).map fun i =>
      let (c, a) := s.scopes[i]!
      Json.mkObj [("id", Json.str s!"s{i}"), ("head", Json.str c.toString), ("arg", toJson a)]
    let axs ← collectAxioms n
    emit h (Json.mkObj [("record", "proof-facts"), ("name", n.toString), ("kind", kindOf ci),
      ("module", (moduleOf env n).toString), ("range", ← rangeJson n), ("errors", Json.arr #[]),
      ("statement", ← ppJson ci.type),
      ("proof_hash", Json.str (hex ((deepHash value).run' {}))),
      ("axioms", toJson (axs.map toString)), ("sorry", toJson (axs.contains ``sorryAx)),
      ("facts", Json.arr items), ("locals", Json.arr locals), ("scopes", Json.arr scopesJson),
      ("visited", toJson s.visited), ("cut", toJson s.cut),
      ("auxiliary", toJson (s.aux.map toString)),
      ("limits", Json.mkObj [("nodes", toJson s.maxNodes), ("facts", toJson s.maxItems)]),
      -- The page: what was asked, the facts selected (at or under `within`) and how many of
      -- them lie before it, the last fact it holds, and whether more remain after it.
      ("page", Json.mkObj [
        ("after", match after with | some a => Json.str (pfId a) | none => Json.null),
        ("within", match within with | some w => Json.str w | none => Json.null),
        ("selected", toJson s.selected), ("before", toJson s.before),
        ("kept", toJson s.items.size),
        ("last", match s.items.back? with
          | some it => Json.str (pfId it.index) | none => Json.null),
        ("more", toJson s.more)]),
      ("outline", Json.arr (s.outline.map fun (k, kind, nm) => Json.mkObj [
        ("id", Json.str (pfId k)), ("kind", Json.str kind),
        ("name", if nm.isAnonymous then Json.null else Json.str nm.eraseMacroScopes.toString),
        ("generated_name", toJson nm.hasMacroScopes)]))])

/-- Every module of the environment with the modules it imports directly: what a record
extracted in this environment can depend on. -/
def moduleRecords (h : IO.FS.Handle) : CoreM Unit := do
  let env ← getEnv
  let names := env.header.moduleNames
  for i in [:names.size] do
    let imports := env.header.moduleData[i]!.imports.map (·.module.toString)
    emit h (Json.mkObj [("record", "module"), ("name", names[i]!.toString),
      ("imports", toJson imports)])

/-- Every module of the specification layer that imports a module of the acceptance layer. -/
def layering (h : IO.FS.Handle) (q : Query) : CoreM Unit := do
  -- Without both layers named (the zero-configuration view) there is no layering to check;
  -- every module would otherwise count as both layers and every import as a violation.
  if q.specLayer.any (·.isAnonymous) || q.acceptLayer.any (·.isAnonymous) then
    emit h (Json.mkObj [("record", "layering"), ("violations", Json.arr #[])])
    return
  let env ← getEnv
  let names := env.header.moduleNames
  let mut violations : Array Json := #[]
  for i in [:names.size] do
    let mod := names[i]!
    unless inLayer q.specLayer mod do continue
    let mut seen : NameSet := {}
    let mut stack : Array Name := #[mod]
    while !stack.isEmpty do
      let m := stack.back!
      stack := stack.pop
      if seen.contains m then continue
      seen := seen.insert m
      if inLayer q.acceptLayer m then
        violations := violations.push (Json.mkObj [("module", mod.toString), ("imports", m.toString)])
      let some idx := env.getModuleIdx? m | continue
      for imp in env.header.moduleData[idx.toNat]!.imports do
        stack := stack.push imp.module
  emit h (Json.mkObj [("record", "layering"), ("violations", Json.arr violations)])

/-! ## Uses and applications

`refs` reports, for every declaration of the project, the project's constants its statement
mentions and those its value uses (a proof, a definition's body): the reverse references of every
declaration follow from it. `apps` reports where one declaration is used and, inside each user's
value, every application of it: the actual argument supplied for each binder, the premise each
proof argument instantiates and where that proof comes from, and the conclusion obtained. The
arguments are read from the elaborated terms, never from the source text.

Both are bounded so that a large project stays fast: a value is entered only along subterms that
mention the declaration (each shared subterm examined once, at most `scanNodes` of them), at most
`appsPerUser` applications are described in each of at most `appsUsers` users, and a term larger
than `termNodes` is shown by its head constant only. What a bound leaves out is reported. A
request that selects its users (`callers`) describes up to `appsSelected` applications in each,
each with every local of its context. -/

def scanNodes : Nat := 1000000
def appsUsers : Nat := 30
def appsPerUser : Nat := 8
def appsSelected : Nat := 64
def termNodes : Nat := 600

/-- The last component of a name. -/
def lastStr : Name → String
  | .str _ s => s | .num _ k => toString k | .anonymous => ""

/-- The inductive type a generated part of it (a constructor, recursor, projection or the lemmas
Lean derives for them) belongs to. -/
def partOf (env : Environment) (n : Name) : Option Name :=
  let p := n.getPrefix
  if p.isAnonymous then none else
  match env.find? n with
  | some (.ctorInfo c) => some c.induct
  | some (.recInfo _) => some p
  | _ =>
    if isAuxRecursor env n || isNoConfusion env n || (env.getProjectionFnInfo? n).isSome then
      some p
    else match env.find? p with
      | some (.ctorInfo c) => some c.induct
      | some (.inductInfo _) =>
        if ["sizeOf_spec", "noConfusionType", "ext", "ext_iff", "inj", "injEq"].contains
          (lastStr n) then some p else none
      | _ => none

/-- The declaration a reader knows a constant by: a generated constant (`foo.proof_1`, a
matcher, an equation lemma, a constructor's derived lemma) stands for the declaration it was
generated for, when that is a declaration. -/
partial def ownerOf (env : Environment) (n : Name) : Name :=
  let go := fun (m : Name) =>
    let rec strip (m : Name) : Name :=
      if m.isAnonymous then m
      else if !userFacing m then strip m.getPrefix
      else match partOf env m with
        | some o => if o == m then m else strip o
        | none => m
    strip m
  let o := go (privateToUserName n)
  if !o.isAnonymous && env.contains o then o else n

def valueOf : ConstantInfo → Option Expr
  | .defnInfo d => some d.value | .thmInfo t => some t.value | .opaqueInfo o => some o.value
  | _ => none

/-- What a declaration's value is to a reader. -/
def valueKind : ConstantInfo → String
  | .thmInfo _ => "proof" | .defnInfo _ => "definition body" | .opaqueInfo _ => "definition body"
  | _ => "none"

/-- The constants a declaration's statement mentions and those its value uses, computed once
per session. -/
abbrev UsedCache := IO.Ref (Std.HashMap Name (Array Name × Array Name))

/-- The number of leading `∀` of a type: the parameters a declaration's value begins with. -/
def arity : Expr → Nat
  | .forallE _ _ b _ => arity b + 1
  | .mdata _ b => arity b
  | _ => 0

/-- A value without the types of its leading `n` parameters, which repeat the statement. -/
def stripParams : Nat → Expr → Expr
  | n + 1, .lam _ _ b _ => stripParams n b
  | n + 1, .mdata _ b => stripParams (n + 1) b
  | _, e => e

def usedOf (cache : UsedCache) (n : Name) (ci : ConstantInfo) : IO (Array Name × Array Name) := do
  if let some r := (← cache.get)[n]? then return r
  let r := (ci.type.getUsedConstants, match valueOf ci with
    | some v => (stripParams (arity ci.type) v).getUsedConstants | none => #[])
  cache.modify (·.insert n r)
  return r

/-- Every constant declared in the modules of `roots`. -/
def projectConstants (roots : Array Name) (walk : Name → Bool := fun _ => true) :
    CoreM (Array Name) := do
  let env ← getEnv
  let mut out := #[]
  for i in [:env.header.moduleNames.size] do
    let mod := env.header.moduleNames[i]!
    if roots.contains mod.getRoot && walk mod then
      out := out ++ env.header.moduleData[i]!.constNames
  return out

/-- For every declaration of the project, the project's constants its statement and its value
mention. -/
def refsRecords (h : IO.FS.Handle) (roots : Array Name) (cache : UsedCache)
    (walk : Name → Bool := fun _ => true) : MetaM Unit := do
  let env ← getEnv
  let isInside ← scopeTest roots
  for n in ← projectConstants roots walk do
    let some ci := env.find? n | continue
    let (st, va) ← usedOf cache n ci
    let inside := fun (a : Array Name) =>
      Json.arr ((a.filter fun c => c != n && isInside c).map (Json.str ·.toString))
    emit h (Json.mkObj [("record", "refs"), ("name", n.toString),
      ("owner", (ownerOf env n).toString), ("module", (moduleOf env n).toString),
      ("kind", kindOf ci), ("user_facing", toJson (userFacing n)),
      ("value_kind", valueKind ci), ("statement", inside st), ("value", inside va)])

/-! ## The map of the project

An `atlas` request answers what a `deps` request answers for every constant of the project's
libraries at once, reachable from a given root or not: one `atlas-decl` record per constant
declared in a module of `roots`, then an `atlas` record with their number. The engine folds the
constants Lean generates into the declarations they belong to (`atlas.py`). -/

/-- What a reader calls a definition or an inductive type beyond its kind: a structure, a class,
an instance, a structure's projection or an abbreviation; none otherwise. -/
def detailOf (n : Name) (ci : ConstantInfo) : MetaM Json := do
  let env ← getEnv
  match ci with
  | .inductInfo _ =>
    return if isClass env n then "class" else if isStructure env n then "structure"
      else Json.null
  | .defnInfo _ =>
    if (env.getProjectionFnInfo? n).isSome then return "projection"
    if ← isInstance n then return "instance"
    if (← getReducibilityStatus n) == .reducible then return "abbrev"
    return Json.null
  | _ => return Json.null

/-- One constant of the project for the map: its kind, module and source lines, whether a reader
knows it by name (`user_facing`), the name its author wrote (`user_name`, a private name
unmangled), its docstring, the project constants its statement and its value mention, how many
other constants each mentions, and whether either mentions `sorryAx`. With `statements`, a
user-facing constant's statement as Lean prints it, cut as a `depnode` record cuts it. -/
def atlasNode (inside : Name → Bool) (statements : Bool) (n : Name) (ci : ConstantInfo) :
    MetaM Json := do
  let env ← getEnv
  let (st, va) := statementAndValueConsts ci
  let ours := fun (a : Array Name) =>
    Json.arr ((a.filter fun c => c != n && inside c).map (Json.str ·.toString))
  let others := fun (a : Array Name) => (a.filter (!inside ·)).size
  let facing := userFacing n
  let doc ← if facing then findDocString? env n else pure none
  let statement ← if statements && facing then
      -- Each statement printed has its own heartbeat budget: a project holds thousands.
      withCurrHeartbeats do
        try
          let ty := toString (← ppExpr ci.type)
          pure (Json.str (if ty.length > 4000 then prefixOf ty 4000 ++ " …" else ty))
        catch _ => pure (Json.str "(not printable)")
    else pure Json.null
  return Json.mkObj [("record", "atlas-decl"), ("name", n.toString),
    ("user_name", (privateToUserName n).toString), ("kind", kindOf ci),
    ("detail", ← detailOf n ci), ("module", (moduleOf env n).toString),
    ("range", ← rangeJson n), ("user_facing", toJson facing),
    ("doc", match doc with | some d => Json.str d | none => Json.null),
    ("statement", statement),
    ("statement_uses", ours st), ("value_uses", ours va),
    ("statement_external", toJson (others st)), ("value_external", toJson (others va)),
    ("sorry", toJson ((st ++ va).contains ``sorryAx))]

/-- Every constant declared in the modules of `roots`, each once, then their number. -/
def atlasRecords (h : IO.FS.Handle) (roots : Array Name) (statements : Bool)
    (walk : Name → Bool := fun _ => true) : MetaM Unit := do
  let env ← getEnv
  let inside ← scopeTest roots
  let mut count := 0
  for n in ← projectConstants roots walk do
    let some ci := env.find? n | continue
    emit h (← atlasNode inside statements n ci)
    count := count + 1
  emit h (Json.mkObj [("record", "atlas"), ("name", ""), ("errors", Json.arr #[]),
    ("count", toJson count), ("statements", toJson statements)])

/-! ## The map's outer ring: what the project uses from outside it

An `outside` request answers, for every constant declared in the project's libraries, the
constants outside them its statement and its value mention directly, each as the constant a
reader knows it by (`outsideOwner`), with its kind, its module and whether the statement
mentions it: an `atlas-outside` record per project constant that mentions any, then an
`outside` record with the number of distinct outside constants. Nothing of what those
constants in turn use is read. The test of which modules are the project's is made once per
session (`scopeTest`), not once per constant. -/

/-- The nearest prefix of `n` that is a constant a reader knows by name, if any. -/
partial def outsidePrefix (env : Environment) : Name → Option Name
  | .str p _ => step p
  | .num p _ => step p
  | .anonymous => none
where
  step (p : Name) : Option Name :=
    if p.isAnonymous then none
    else if env.contains p && userFacing p then some p
    else outsidePrefix env p

/-- The constant a reader knows an outside constant by, folded as the map folds the project's
(`folding.py`): a constructor or a recursor stands for its inductive type, an auxiliary
recursor (`casesOn`, `brecOn`, …), a `noConfusion` or a structure's field for the type it was
made for, any other
constant a reader does not know by name (a `match_1`, a `_proof_1`) for its nearest prefix
that is one, else itself. -/
partial def outsideOwner (env : Environment) (n : Name) : Name :=
  match env.find? n with
  | some (.ctorInfo c) => outsideOwner env c.induct
  | some (.recInfo _) => if env.contains n.getPrefix then outsideOwner env n.getPrefix else n
  | _ =>
    if (isAuxRecursor env n || isNoConfusion env n || (env.getProjectionFnInfo? n).isSome)
        && env.contains n.getPrefix then
      outsideOwner env n.getPrefix
    else if userFacing n then n else (outsidePrefix env n).getD n

def outsideRecords (h : IO.FS.Handle) (roots : Array Name)
    (walk : Name → Bool := fun _ => true) : MetaM Unit := do
  let env ← getEnv
  let inside ← scopeTest roots
  -- Each distinct outside constant is folded once, and each folded declaration described once
  -- (its name, kind and module as text): a project mentions a few tens of thousands of
  -- distinct outside constants, hundreds of thousands of times.
  let mut owner : Std.HashMap Name Name := {}
  let mut described : Std.HashMap Name Json := {}
  for n in ← projectConstants roots walk do
    let some ci := env.find? n | continue
    let (st, va) := statementAndValueConsts ci
    -- Each outside declaration once, with whether the statement mentions it.
    let mut outs : Array Name := #[]
    let mut added : Std.HashSet Name := {}
    let mut inStatement : Std.HashSet Name := {}
    for (cs, isSt) in [(st, true), (va, false)] do
      for c in cs do
        if inside c then continue
        let o ← match owner[c]? with
          | some o => pure o
          | none => do
            let o := outsideOwner env c
            owner := owner.insert c o
            pure o
        if isSt then inStatement := inStatement.insert o
        unless added.contains o do
          added := added.insert o
          outs := outs.push o
    if outs.isEmpty then continue
    let mut entries : Array Json := #[]
    for o in outs do
      let d ← match described[o]? with
        | some d => pure d
        | none => do
          let kind := match env.find? o with | some oi => kindOf oi | none => "unknown"
          let d := Json.arr #[Json.str o.toString, Json.str kind,
            Json.str (moduleOf env o).toString]
          described := described.insert o d
          pure d
      entries := entries.push (match d with
        | .arr xs => Json.arr (xs.push (toJson (inStatement.contains o)))
        | other => other)
    emit h (Json.mkObj [("record", "atlas-outside"), ("name", n.toString),
      ("module", (moduleOf env n).toString), ("outside", Json.arr entries)])
  emit h (Json.mkObj [("record", "outside"), ("name", ""), ("errors", Json.arr #[]),
    ("count", toJson described.size)])

/-! ## Constants of the project's other dependencies

A `dependencies` request answers, after the session's other requests, for every project
declaration whose record the session wrote (or, with `every`, every project constant), the
constants of a package the project requires other than Mathlib (`roots`) that its statement and,
for a definition, its value mention directly (a theorem's proof is not walked), each folded as
the map folds outside constants (`outsideOwner`): a `dependency-uses` record per such
declaration, and a `dependency-decl` record for each of those constants, once: its kind, module,
package, signature as Lean prints it and docstring. Nothing of what it in turn uses is read. A
constant whose signature cannot be printed gets its `error` instead. -/

def dependencyRecords (h : IO.FS.Handle) (inside : Name → Bool) (pairs : Array String)
    (seen : IO.Ref NameSet) (every : Bool) (roots : Array Name) : MetaM Unit := do
  let env ← getEnv
  let mut pkgOf : Std.HashMap Name String := {}
  for p in pairs do
    match p.splitOn "=" with
    | [r, pkg] => pkgOf := pkgOf.insert r.toName pkg
    | _ => pure ()
  let mut written : Array Name := #[]
  if every then
    written ← projectConstants roots
  else
    -- `NameSet` is a red-black tree on some Lean versions and a tree set on others: both are
    -- walked with `for`.
    for n in (← seen.get) do
      written := written.push n
  let mut done : NameSet := {}
  let mut count := 0
  for n in written do
    let some ci := env.find? n | continue
    -- A theorem's proof is not walked: what a reviewer reads of a theorem is its statement,
    -- and a proof term can be far larger than everything else a session reads.
    let (st, va) := match ci with
      | .thmInfo t => (t.type.getUsedConstants, #[])
      | _ => statementAndValueConsts ci
    let mut deps : Array Name := #[]
    for c in st ++ va do
      if inside c then continue
      unless pkgOf.contains (moduleOf env c).getRoot do continue
      let o := outsideOwner env c
      unless deps.contains o do deps := deps.push o
    if deps.isEmpty then continue
    emit h (Json.mkObj [("record", "dependency-uses"), ("name", n.toString),
      ("uses", toJson (deps.map (·.toString)))])
    for d in deps do
      if done.contains d then continue
      done := done.insert d
      count := count + 1
      let some dci := env.find? d | continue
      let base : List (String × Json) := [("record", "dependency-decl"), ("name", d.toString),
        ("kind", kindOf dci), ("module", (moduleOf env d).toString),
        ("dependency", Json.str ((pkgOf[(moduleOf env d).getRoot]?).getD ""))]
      let described ← withCurrHeartbeats do
        try
          let sig := Json.mkObj (← ppFields dci.type)
          let doc ← findDocString? env d
          pure ([("signature", sig),
            ("doc", match doc with | some t => Json.str t | none => Json.null)] :
              List (String × Json))
        catch err => pure [("error", Json.str s!"probe-error: {← err.toMessageData.toString}")]
      emit h (Json.mkObj (base ++ described))
  emit h (Json.mkObj [("record", "dependencies"), ("name", ""), ("errors", Json.arr #[]),
    ("count", toJson count)])

/-- The constant a type denies and the form of the denial, when the type is `¬ S` or
`S → False` with `S` a constant; nothing is unfolded. -/
def deniedConst (ty : Expr) : Option (Name × String) :=
  let ty := ty.consumeMData
  if ty.isAppOfArity ``Not 1 then
    match ty.appArg!.consumeMData with
    | .const s _ => some (s, "not")
    | _ => none
  else match ty with
    | .forallE _ d b _ =>
      match d.consumeMData, b.consumeMData with
      | .const s _, .const f _ => if f == ``False then some (s, "implies-false") else none
      | _, _ => none
    | _ => none

/-- For the propositions `specs` (those of clauses without a refutation), a `negation` record
for each theorem of the project whose type is `¬ S` or `S → False` with `S` one of them, then
a `negations` record with the number of theorems searched. It is one pass over the project's
constants that compares the shape of each theorem's type, so its cost does not grow with the
number of propositions. -/
def negationRecords (h : IO.FS.Handle) (roots : Array Name) (specs : Array String) :
    MetaM Unit := do
  let env ← getEnv
  let wanted : NameSet := specs.foldl (fun s n => s.insert n.toName) {}
  let mut searched := 0
  let mut found := 0
  unless wanted.isEmpty do
    for n in ← projectConstants roots do
      let some (.thmInfo ti) := env.find? n | continue
      unless userFacing n do continue
      searched := searched + 1
      let ty ← if ti.type.hasMVar then instantiateMVars ti.type else pure ti.type
      let some (s, form) := deniedConst ty | continue
      unless wanted.contains s do continue
      found := found + 1
      emit h (Json.mkObj [("record", "negation"), ("name", n.toString), ("spec", s.toString),
        ("form", Json.str form), ("module", (moduleOf env n).toString),
        ("range", ← rangeJson n)])
  emit h (Json.mkObj [("record", "negations"), ("searched", toJson searched),
    ("found", toJson found), ("errors", Json.arr #[])])

/-- A binder around an occurrence inside a value: a `fun` (one of the declaration's own
parameters when it is one of the value's leading binders), a `let`, a `have` (a `fun` applied
to the proof of its premise) or a `∀`. Its type and value have loose bound variables for the
binders outside it. -/
structure Binder where
  name : Name
  type : Expr
  bi : BinderInfo
  value : Option Expr := none
  pos : SubExpr.Pos
  param : Bool := false
  kind : String
  deriving Inhabited

structure Occ where
  e : Expr
  pos : SubExpr.Pos
  binders : Array Binder

structure ScanState where
  memo : Std.HashMap Expr Bool := {}
  visited : Nat := 0
  occs : Array Occ := #[]
  /-- Some occurrence is not described: the budget of subterms or of applications ran out. -/
  cut : Bool := false

/-- Whether `e` mentions the constant `f`; each shared subterm is examined once. -/
partial def mentions (f : Name) (e : Expr) : StateM ScanState Bool := do
  match e with
  | .const n _ => return n == f
  | .app .. | .lam .. | .forallE .. | .letE .. | .mdata .. | .proj .. =>
    if let some b := (← get).memo[e]? then return b
    if (← get).visited ≥ scanNodes then
      modify fun s => { s with cut := true }
      return false
    modify fun s => { s with visited := s.visited + 1 }
    let b ← match e with
      | .app g a => do if ← mentions f g then pure true else mentions f a
      | .lam _ t b _ | .forallE _ t b _ => do
        if ← mentions f t then pure true else mentions f b
      | .letE _ t v b _ => do
        if ← mentions f t then pure true
        else if ← mentions f v then pure true else mentions f b
      | .mdata _ b | .proj _ _ b => mentions f b
      | _ => pure false
    modify fun s => { s with memo := s.memo.insert e b }
    return b
  | _ => return false

/-- The applications of `f` in `e` (at position `pos`, under binders `bs`), at most `cap`.
`params` counts the leading binders still to be read as the declaration's own parameters. -/
partial def collect (f : Name) (cap : Nat) (e : Expr) (pos : SubExpr.Pos) (bs : Array Binder)
    (params : Nat) : StateM ScanState Unit := do
  unless ← mentions f e do return
  if (← get).occs.size ≥ cap then
    modify fun s => { s with cut := true }
    return
  let record := modify fun (s : ScanState) => { s with occs := s.occs.push ⟨e, pos, bs⟩ }
  match e with
  | .const n _ => if n == f then record
  | .app .. =>
    let args := e.getAppArgs
    if e.getAppFn.consumeMData.isConstOf f then
      record
      for i in [:args.size] do
        collect f cap args[i]! (pos.pushNaryArg args.size i) bs 0
    else match e with
      | .app (.lam n t b bi) v =>
        collect f cap v pos.pushAppArg bs 0
        collect f cap t pos.pushAppFn.pushBindingDomain bs 0
        collect f cap b pos.pushAppFn.pushBindingBody
          (bs.push { name := n, type := t, bi, value := some v, pos := pos.pushAppFn,
                     kind := "have" }) 0
      | .app g a =>
        collect f cap g pos.pushAppFn bs 0
        collect f cap a pos.pushAppArg bs 0
      | _ => pure ()
  | .lam n t b bi =>
    -- The type of one of the declaration's own parameters repeats its statement.
    unless params > 0 do collect f cap t pos.pushBindingDomain bs 0
    collect f cap b pos.pushBindingBody
      (bs.push { name := n, type := t, bi, pos, param := params > 0, kind := "fun" }) (params - 1)
  | .forallE n t b bi =>
    collect f cap t pos.pushBindingDomain bs 0
    collect f cap b pos.pushBindingBody (bs.push { name := n, type := t, bi, pos, kind := "forall" }) 0
  | .letE n t v b _ =>
    collect f cap t pos.pushLetVarType bs 0
    collect f cap v pos.pushLetValue bs 0
    collect f cap b pos.pushLetBody
      (bs.push { name := n, type := t, bi := .default, value := some v, pos, kind := "let" }) 0
  | .mdata _ b => collect f cap b pos bs params
  | .proj _ _ b => collect f cap b pos.pushProj bs 0
  | _ => pure ()

/-- Runs `k` with the binders `bs` as local declarations of the context, and their variables. -/
def withBinders : List Binder → Array Expr → (Array Expr → MetaM α) → MetaM α
  | [], xs, k => k xs
  | b :: bs, xs, k => do
    let ty := b.type.instantiateRev xs
    match b.value with
    | some v => withLetDecl b.name ty (v.instantiateRev xs) fun x => withBinders bs (xs.push x) k
    | none => withLocalDecl b.name b.bi ty fun x => withBinders bs (xs.push x) k

/-- The number of nodes of `e`, counted without sharing, up to just past `cap`. -/
def sizeUpTo (e : Expr) (cap : Nat) : Nat := Id.run do
  let mut stack := #[e]
  let mut n := 0
  while !stack.isEmpty && n ≤ cap do
    let x := stack.back!
    stack := stack.pop
    n := n + 1
    match x with
    | .app f a => stack := (stack.push f).push a
    | .lam _ t b _ | .forallE _ t b _ => stack := (stack.push t).push b
    | .letE _ t v b _ => stack := ((stack.push t).push v).push b
    | .mdata _ b | .proj _ _ b => stack := stack.push b
    | _ => pure ()
  return n

/-- A term printed with its variables marked, or, when it is larger than `cap` nodes, its head
constant only. -/
def ppBounded (e : Expr) (vars : Array FVarId) (cap : Nat := termNodes) : MetaM Json := do
  if sizeUpTo e cap > cap then
    let head := match e.getAppFn.consumeMData with
      | .const c _ => Json.str c.toString | _ => Json.null
    return Json.mkObj [("text", Json.str "(a large term)"), ("large", toJson true),
      ("head", head)]
  withCurrHeartbeats (ppJson e vars)

def binderInfoStr : BinderInfo → String
  | .default => "explicit" | .implicit => "implicit"
  | .strictImplicit => "strict-implicit" | .instImplicit => "instance"

/-- What a local of an application's context is: one of the caller's own parameters,
hypotheses or instances (a parameter of a constant Lean generated, when the caller is one), or
a hypothesis, fact, definition or variable introduced inside its value. -/
def localKind (b : Binder) (helper prop : Bool) : String :=
  if b.param then
    if helper then "helper parameter"
    else if b.bi.isInstImplicit then "caller instance"
    else if prop then "caller hypothesis" else "caller parameter"
  else if b.value.isSome then (if prop then "local fact" else "local definition")
  else if prop then "local hypothesis" else "local variable"

/-- Where the term `e` that supplies an argument comes from, as far as the term shows: one of
the caller's own hypotheses, parameters or instances; a hypothesis or fact introduced inside the
value; a theorem or definition applied there; a constructor; a projection of a structure; an
instance; or a term built in place. Transports (`Eq.mpr`, `cast`, `id`) are looked through and
named. `depth` bounds how far the origin of a part is followed. -/
partial def originJson (xs : Array Expr) (bs : Array Binder) (helper : Bool) (depth : Nat)
    (e : Expr) (through : Array Name := #[]) : MetaM Json := do
  let e := e.consumeMData
  let env ← getEnv
  let fn := e.getAppFn.consumeMData
  let nargs := e.getAppNumArgs
  let tail := (if through.isEmpty then [] else [("through", toJson (through.map toString))])
    ++ (if nargs > 0 && !(fn matches .const ..) then [("applied", toJson true)] else [])
  let sub := fun (x : Expr) => if depth == 0 then pure Json.null
    else originJson xs bs helper (depth - 1) x
  match fn with
  | .fvar _ =>
    match xs.findIdx? (· == fn) with
    | some j =>
      let b := bs[j]!
      let prop ← try isProp (← inferType fn) catch _ => pure false
      let kind := localKind b helper prop
      let by_ ← match b.value with
        | some v => sub (v.instantiateRevRange 0 j xs)
        | none => pure Json.null
      return Json.mkObj ([("kind", Json.str kind), ("local", toJson j),
        ("name", Json.str b.name.eraseMacroScopes.toString), ("id", Json.str (toString b.pos)),
        ("binder", Json.str b.kind)] ++ (if by_.isNull then [] else [("by", by_)]) ++ tail)
    | none => return Json.mkObj ([("kind", Json.str "local hypothesis")] ++ tail)
  | .const c _ =>
    if (c == ``id || c == ``Eq.mpr || c == ``Eq.mp || c == ``cast) && nargs ≥ 2 then
      return ← originJson xs bs helper depth e.appArg! (through.push c)
    if c == ``Eq.ndrec && nargs == 6 then
      return ← originJson xs bs helper depth (e.getArg! 3) (through.push c)
    match env.find? c with
    | some (.ctorInfo ci) =>
      let parts ← if depth == 0 then pure #[] else
        (e.getAppArgs.extract ci.numParams nargs).filterMapM fun a => do
          if ← (try isProof a catch _ => pure false) then some <$> sub a else pure none
      return Json.mkObj ([("kind", Json.str "construction"), ("name", Json.str c.toString),
        ("parts", Json.arr parts)] ++ tail)
    | _ =>
      if let some info := env.getProjectionFnInfo? c then
        let of_ ← if nargs > info.numParams then sub (e.getArg! info.numParams)
          else pure Json.null
        return Json.mkObj ([("kind", Json.str "projection"), ("name", Json.str c.toString),
          ("field", Json.str (lastStr c)), ("of", of_)] ++ tail)
      if ← isInstance c then
        return Json.mkObj ([("kind", Json.str "instance"), ("name", Json.str c.toString)] ++ tail)
      let k := match env.find? c with
        | some (.thmInfo _) => "theorem application" | _ => "application"
      return Json.mkObj ([("kind", Json.str k), ("name", Json.str c.toString),
        ("owner", Json.str (ownerOf env c).toString)] ++ tail)
  | .proj s i b =>
    let field := ((getStructureFields env s)[i]?).map (·.toString) |>.getD (toString (i + 1))
    return Json.mkObj ([("kind", Json.str "projection"), ("structure", Json.str s.toString),
      ("field", Json.str field), ("of", ← sub b)] ++ tail)
  | .lam .. | .letE .. => return Json.mkObj ([("kind", Json.str "built in place")] ++ tail)
  | .lit _ => return Json.mkObj ([("kind", Json.str "literal")] ++ tail)
  | .mvar _ => return Json.mkObj ([("kind", Json.str "unassigned")] ++ tail)
  | _ => return Json.mkObj ([("kind", Json.str "other")] ++ tail)

/-- Where a data argument comes from: a variable of the context (as `originJson` says), a field
of a structure (not of a class instance), or a term built in the caller, with its head. -/
def termOrigin (xs : Array Expr) (bs : Array Binder) (helper : Bool) (e : Expr) : MetaM Json := do
  let e := e.consumeMData
  let env ← getEnv
  let fn := e.getAppFn.consumeMData
  let field := match fn with
    | .proj s .. => !isClass env s
    | .const c _ => match env.getProjectionFnInfo? c with
      | some info => !info.fromClass
      | none => false
    | _ => false
  if fn.isFVar || field then return ← originJson xs bs helper 1 e
  let head := match fn with | .const c _ => Json.str c.toString | _ => Json.null
  return Json.mkObj [("kind", Json.str "term"), ("head", head)]

/-- Whether a binder's type makes it a type or a family of types (`Type`, `α → Type`), read
without unfolding; a proposition or a predicate (`Prop`, `α → Prop`) is not one. -/
def isTypeFormer : Expr → Bool
  | .forallE _ _ b _ => isTypeFormer b
  | .mdata _ b => isTypeFormer b
  | e => e.isSort && !e.isProp

/-- The binders among the first `n` of a type that `e`, under those `n` binders, mentions: the
`j`-th is the loose bound variable `n - 1 - j`. -/
def bvarsAmong (e : Expr) (n : Nat) : List Nat :=
  (List.range n).filter fun j => e.hasLooseBVar (n - 1 - j)

/-- A local of the context of an application, as its records list it. -/
def localJson (xs : Array Expr) (vars : Array FVarId) (bs : Array Binder) (helper : Bool)
    (j : Nat) : MetaM Json := do
  let b := bs[j]!
  let ty ← inferType xs[j]!
  let prop ← try isProp ty catch _ => pure false
  return Json.mkObj [("local", toJson j),
    ("name", Json.str b.name.eraseMacroScopes.toString), ("id", Json.str (toString b.pos)),
    ("binder", Json.str b.kind), ("parameter", toJson b.param),
    ("kind", Json.str (localKind b helper prop)), ("type", ← ppBounded ty vars)]

/-- One application of `f`: each binder of `f`'s type paired with the argument supplied for it,
the premise each proof argument instantiates and where it comes from, the binders left
unsupplied, and the type of the application, all in the context of the binders around it. Each
binder records the earlier binders its type mentions (`depends`), and the type of the application
those it mentions (`result_depends`), read from `f`'s type before any argument is substituted;
both are null from the first binder Lean had to unfold `f`'s type to reach. With `context`, every
local of the context is listed, not only those the application mentions. -/
def appJson (f : Name) (caller : Name) (helper : Bool) (k : Nat) (occ : Occ)
    (context : Bool := false) : MetaM Json :=
  withBinders occ.binders.toList #[] fun xs => do
    let env ← getEnv
    let vars := xs.map (·.fvarId!)
    let a := occ.e.instantiateRev xs
    let some fci := env.find? f | return Json.null
    let args := a.getAppArgs
    let ls := match a.getAppFn.consumeMData with | .const _ ls => ls | _ => []
    let mut ty := fci.instantiateTypeLevelParams ls
    -- `f`'s type with its binders left bound, read alongside `ty` while it is a `∀` as written.
    let mut raw : Option Expr := some ty
    let mut params : Array Json := #[]
    let mut extra := 0
    for i in [:args.size] do
      let arg := args[i]!
      unless ty.isForall do
        ty ← try withCurrHeartbeats (whnf ty) catch _ => pure ty
      match ty with
      | .forallE bn bt bb bbi =>
        let (deps, rest) := match raw.map (·.consumeMData) with
          | some (.forallE _ rt rb _) => (some (bvarsAmong rt i), some rb)
          | _ => (none, none)
        raw := rest
        let prop ← try isProp bt catch _ => pure false
        let role := if bbi.isInstImplicit then "instance" else if prop then "premise"
          else "parameter"
        let origin ← try
            if role == "parameter" then termOrigin xs occ.binders helper arg
            else originJson xs occ.binders helper 2 arg
          catch _ => pure (Json.mkObj [("kind", Json.str "other")])
        let shown ← if role == "premise" then pure Json.null else ppBounded arg vars
        params := params.push (Json.mkObj [("index", toJson i),
          ("binder", Json.str bn.eraseMacroScopes.toString),
          ("binder_info", Json.str (binderInfoStr bbi)), ("role", Json.str role),
          ("type", ← ppBounded bt vars (termNodes * 5)), ("argument", shown),
          ("origin", origin), ("depends", toJson deps),
          ("type_former", toJson (role == "parameter" && isTypeFormer bt))])
        ty := bb.instantiate1 arg
      | _ =>
        extra := args.size - i
        break
    -- The binders the application leaves to its context: premises not supplied here.
    let open_ ← forallTelescope ty fun ys _ => ys.mapM fun y => do
      let d ← y.fvarId!.getDecl
      let prop ← try isProp d.type catch _ => pure false
      return Json.mkObj [("binder", Json.str d.userName.eraseMacroScopes.toString),
        ("role", Json.str (if d.binderInfo.isInstImplicit then "instance"
          else if prop then "premise" else "parameter"))]
    let used := (collectFVars {} a).fvarIds
    let locals ← (List.range xs.size).toArray.filterMapM fun j => do
      unless used.contains vars[j]! do return none
      some <$> localJson xs vars occ.binders helper j
    let all ← if context then
        (List.range xs.size).toArray.mapM (localJson xs vars occ.binders helper)
      else pure #[]
    let resultDeps := raw.map (bvarsAmong · params.size)
    let fields : List (String × Json) := [("record", "app"), ("name", f.toString),
      ("caller", caller.toString),
      ("index", toJson k), ("path", Json.str (toString occ.pos)),
      ("args", toJson args.size), ("params", Json.arr params), ("extra_args", toJson extra),
      ("open", Json.arr open_), ("result", ← ppBounded ty vars (termNodes * 5)),
      ("result_depends", toJson resultDeps), ("locals", Json.arr locals)]
    return Json.mkObj (fields ++ (if context then [("context", Json.arr all)] else []))

/-- Where `target` is used in the project (or in `callers` and the constants Lean generated for
them), and its applications there. -/
def appsRecords (h : IO.FS.Handle) (roots : Array Name) (cache : UsedCache) (target : Name)
    (callers : Option (Array String)) : MetaM Unit := do
  let env ← getEnv
  let some tci := env.find? target
    | emit h (Json.mkObj [("record", "uses"), ("name", target.toString),
        ("errors", toJson #["missing"])])
  let selected := (callers.getD #[]).map (·.toName)
  let candidates ← match callers with
    | some _ => do
      let all ← projectConstants roots
      pure (all.filter fun n => selected.contains n || selected.contains (ownerOf env n))
    | none => projectConstants roots
  let perUser := if callers.isSome then appsSelected else appsPerUser
  let mut users : Array Name := #[]
  for n in candidates do
    if n == target then continue
    let some ci := env.find? n | continue
    let (st, va) ← usedOf cache n ci
    let inSt := st.contains target
    let inVa := va.contains target
    unless inSt || inVa do continue
    if inVa then users := users.push n
    emit h (Json.mkObj [("record", "user"), ("name", target.toString), ("user", n.toString),
      ("owner", (ownerOf env n).toString), ("module", (moduleOf env n).toString),
      ("kind", kindOf ci), ("user_facing", toJson (userFacing n)),
      ("value_kind", valueKind ci), ("statement", toJson inSt), ("value", toJson inVa)])
  -- Applications: user-facing users first, then generated ones, each in its own budget.
  let ordered := users.filter userFacing ++ users.filter (!userFacing ·)
  let mut described := 0
  let mut skipped := 0
  for n in ordered do
    let some ci := env.find? n | continue
    let some v := valueOf ci | continue
    if described ≥ appsUsers then
      skipped := skipped + 1
      continue
    described := described + 1
    let helper := !userFacing n
    tryCatchRuntimeEx (withCurrHeartbeats do
        let ((), s) := (collect target perUser v .root #[] (arity ci.type)).run {}
        let mut k := 0
        for occ in s.occs do
          let j ← tryCatchRuntimeEx
            (withCurrHeartbeats (appJson target n helper k occ (context := callers.isSome)))
            (fun err => do return Json.mkObj [("record", "app"), ("name", target.toString),
              ("caller", n.toString), ("index", toJson k), ("path", Json.str (toString occ.pos)),
              ("errors", toJson #[s!"probe-error: {← err.toMessageData.toString}"])])
          unless j.isNull do emit h j
          k := k + 1
        emit h (Json.mkObj [("record", "appscan"), ("name", target.toString),
          ("caller", n.toString), ("found", toJson s.occs.size), ("cut", toJson s.cut),
          ("range", ← rangeJson (ownerOf env n))]))
      (fun err => do
        emit h (Json.mkObj [("record", "appscan"), ("name", target.toString),
          ("caller", n.toString), ("cut", toJson true),
          ("errors", toJson #[s!"probe-error: {← err.toMessageData.toString}"])]))
  let fields : List (String × Json) := [("record", "uses"), ("name", target.toString),
    ("errors", Json.arr #[]), ("module", (moduleOf env target).toString), ("kind", kindOf tci),
    ("searched", toJson candidates.size), ("described", toJson described),
    ("not_described", toJson skipped)]
  emit h (Json.mkObj (fields ++ (if callers.isSome then
    [("selected", toJson ((selected.filter env.contains).map toString))] else [])))

end ProofLensProbe

open ProofLensProbe in
#eval show MetaM Unit from do
  let some qpath ← IO.getEnv "PROOFLENS_QUERY" | throwError "PROOFLENS_QUERY unset"
  let some opath ← IO.getEnv "PROOFLENS_OUT" | throwError "PROOFLENS_OUT unset"
  let q ← match (Json.parse (← IO.FS.readFile qpath)) >>= fromJson? (α := Query) with
    | .ok q => pure q
    | .error e => throwError s!"bad query: {e}"
  let roots := q.scope_roots.map (·.toName)
  let walk := walkTest q.walk_modules
  let seen ← IO.mkRef ({} : NameSet)
  let used : UsedCache ← IO.mkRef {}
  let inside ← scopeTest roots
  let h ← IO.FS.Handle.mk opath .write
  -- Every expression is printed complete (`printInFull`).
  withOptions printInFull do
    emit h (Json.mkObj [("record", "env"), ("lean", Lean.versionString),
      ("githash", Lean.githash)])
    layering h q
    for r in q.requests do
      -- Each request has its own heartbeat budget. A request that fails, including by running
      -- out of heartbeats (a runtime exception, which `try` does not catch), emits an error
      -- record for itself and the probe goes on.
      tryCatchRuntimeEx (withBudget q.max_heartbeats <| withCurrHeartbeats do
        match r.kind with
        | "spec" => specRecord h q inside seen r.name.toName
        | "accept" | "refute" =>
          proofRecord h q inside seen r.kind r.name.toName (r.spec.map (·.toName))
        | "accept-from" =>
          proofRecord h q inside seen r.kind r.name.toName (r.spec.map (·.toName))
            ((r.assumes.getD #[]).toList.map (·.toName))
        | "witness" => proofRecord h q inside seen "witness" r.name.toName none
        | "index" => do indexRecords h roots walk; moduleDocRecords h roots walk
        | "moddocs" => moduleDocRecords h roots walk
        | "names" => namesRecord h (r.names.getD #[])
        | "link" => linkRecord h q inside seen r.name.toName
        | "deps" => depsRecords h inside r.name.toName
        | "proof-facts" =>
          proofFactsRecord h q roots r.name.toName r.facts_after r.facts_within
        | "modules" => moduleRecords h
        | "decl" => do
          let env ← getEnv
          if let some ci := env.find? r.name.toName then
            let (j, used) ← declRecord inside r.name.toName ci
            seen.modify (·.insert r.name.toName)
            emit h j
            let members ← emitClosure h inside r.name.toName used seen
            emit h (Json.mkObj [("record", "defclosure"), ("name", r.name),
              ("closure", toJson members)])
          else
            emit h (Json.mkObj [("record", "defclosure"), ("name", r.name),
              ("errors", toJson #["missing"])])
        | "refs" => refsRecords h roots used walk
        | "atlas" => atlasRecords h roots (r.statements.getD false) walk
        | "dependencies" =>
          dependencyRecords h inside (r.roots.getD #[]) seen (r.every.getD false) roots
        | "outside" => outsideRecords h roots walk
        | "negations" => negationRecords h roots (r.names.getD #[])
        | "apps" => appsRecords h roots used r.name.toName r.callers
        | _ => pure ())
        (fun err => do
          let assumed : List (String × Json) := match r.assumes with
            | some a => [("assumes", toJson a)]
            | none => []
          let base : List (String × Json) :=
            [("record", if r.kind == "decl" then "defclosure" else r.kind),
            ("name", r.name), ("spec", match r.spec with | some x => Json.str x | none => Json.null),
            ("errors", toJson #[s!"probe-error: {← err.toMessageData.toString}"])]
          emit h (Json.mkObj (base ++ assumed)))
    -- Every record reaches the file before `done` says how many bytes precede it, so a
    -- reader can tell a complete output from one cut short. A write that fails (a full disk)
    -- raises here or in `emit`, and the session ends with an error.
    h.flush
    let bytes := (← System.FilePath.metadata opath).byteSize
    emit h (Json.mkObj [("record", "done"), ("bytes", toJson bytes.toNat)])
    h.flush
