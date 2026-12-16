"""
linalg_verifier.py - Exact SymPy Linear Algebra Verifier for Pythos (v1.9.16)

Supports exact symbolic verification of:
- Eigenvalues (with algebraic multiplicity awareness)
- Determinants
- Dot products & orthogonality/perpendicularity proofs
- 3D Cross products
- Matrix inverses
- Matrix multiplication
"""

import re
import sympy as sp
from safe_sympify import safe_sympify


def _make_linalg_locals():
    return {
        "pi": sp.pi,
        "e": sp.E,
        "E": sp.E,
        "I": sp.I,
        "i": sp.I,
        "sqrt": sp.sqrt,
        "sin": sp.sin,
        "cos": sp.cos,
        "tan": sp.tan,
        "Rational": sp.Rational,
    }


def _parse_scalar(val):
    if isinstance(val, (int, float)):
        if isinstance(val, int):
            return sp.Integer(val)
        return sp.nsimplify(val, rational=False)
    s = str(val).strip()
    s = s.replace("\u2212", "-").replace("^", "**")
    s = re.sub(r"\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}", r"(\1)/(\2)", s)
    s = re.sub(r"\\sqrt\s*\{([^{}]+)\}", r"sqrt(\1)", s)
    s = s.replace("\\pi", "pi").replace("π", "pi")
    s = re.sub(r"(\d)\s*([a-zA-Z(])", r"\1*\2", s)
    return safe_sympify(s, locals=_make_linalg_locals())


def _parse_vector(vec):
    if isinstance(vec, (list, tuple)):
        return [_parse_scalar(x) for x in vec]
    s = str(vec).strip()
    s = re.sub(r"^[\(\[\<⟨]+|[\)\]\>⟩]+$", "", s).strip()
    parts = [p.strip() for p in s.split(",") if p.strip()]
    if not parts:
        raise ValueError("Empty vector")
    return [_parse_scalar(p) for p in parts]


def _parse_matrix(mat):
    if isinstance(mat, list) and len(mat) > 0 and isinstance(mat[0], (list, tuple)):
        rows = [[_parse_scalar(el) for el in row] for row in mat]
        return sp.Matrix(rows)
    s = str(mat).strip()
    # Support LaTeX bmatrix/pmatrix/vmatrix
    m_env = re.search(r"\\begin\{[bpvV]?matrix\}([\s\S]*?)\\end\{[bpvV]?matrix\}", s)
    if m_env:
        body = m_env.group(1).strip()
        raw_rows = [r.strip() for r in re.split(r"\\\\|\n", body) if r.strip()]
        rows = [[_parse_scalar(cell.strip()) for cell in r.split("&")] for r in raw_rows]
        return sp.Matrix(rows)
    # Support nested bracket notation [[1, 2], [3, 4]]
    s_clean = s.replace("\u2212", "-")
    if s_clean.startswith("[[") and s_clean.endswith("]]"):
        inner = s_clean[1:-1]
        row_strs = re.findall(r"\[([^\[\]]+)\]", inner)
        if row_strs:
            rows = [[_parse_scalar(c.strip()) for c in r.split(",")] for r in row_strs]
            return sp.Matrix(rows)
    # Support semicolon-separated rows: "1, 2; 3, 4"
    if ";" in s_clean:
        s_clean = re.sub(r"^[\(\[]|[\)\]]$", "", s_clean).strip()
        raw_rows = [r.strip() for r in s_clean.split(";") if r.strip()]
        rows = [[_parse_scalar(c.strip()) for c in re.split(r"[,\s]+", r) if c.strip()] for r in raw_rows]
        return sp.Matrix(rows)
    raise ValueError(f"Could not parse matrix: {s[:80]}")


def _scalars_equal(a, b) -> bool:
    try:
        diff = sp.simplify(sp.together(a - b))
        if diff == 0:
            return True
        if not diff.free_symbols:
            c = complex(sp.N(diff, 25))
            return abs(c) < 1e-8
    except Exception:
        pass
    return False


def verify_linear_algebra(claim: dict) -> dict:
    """
    Dispatches linear algebra verification based on `operation` or payload keys:
    eigenvalues, determinant, dot_product, orthogonal, cross_product, matrix_inverse, matrix_multiply.
    """
    if not isinstance(claim, dict):
        return {"verified": False, "status": "UNKNOWN", "reason": "Invalid linear algebra claim payload"}

    op = str(claim.get("operation") or claim.get("claim_type") or "").strip().lower()
    if not op:
        if "proposed_eigenvalues" in claim:
            op = "eigenvalues"
        elif "proposed_determinant" in claim:
            op = "determinant"
        elif "proposed_vector" in claim and "vector_a" in claim and "vector_b" in claim:
            op = "cross_product"
        elif "proposed_dot_product" in claim or "proposed_orthogonal" in claim:
            op = "dot_product"
        elif "proposed_inverse" in claim:
            op = "matrix_inverse"
        elif "proposed_product" in claim:
            op = "matrix_multiply"

    try:
        if op in ("eigenvalues", "eigenvalue"):
            mat = _parse_matrix(claim.get("matrix"))
            if mat.rows != mat.cols:
                return {"verified": False, "status": "UNKNOWN", "reason": "Eigenvalues require a square matrix"}
            proposed_raw = claim.get("proposed_eigenvalues")
            if proposed_raw is None:
                return {"verified": False, "status": "UNKNOWN", "reason": "Missing proposed_eigenvalues"}
            if isinstance(proposed_raw, str):
                proposed_list = [_parse_scalar(p) for p in re.split(r"[,;]+", proposed_raw) if p.strip()]
            elif isinstance(proposed_raw, list):
                proposed_list = [_parse_scalar(p) for p in proposed_raw]
            else:
                return {"verified": False, "status": "UNKNOWN", "reason": "Invalid proposed_eigenvalues format"}
            if not proposed_list:
                return {"verified": False, "status": "UNKNOWN", "reason": "Empty proposed_eigenvalues"}

            true_eigs_dict = mat.eigenvals()
            true_distinct = list(true_eigs_dict.keys())
            true_with_mult = []
            for ev, mult in true_eigs_dict.items():
                true_with_mult.extend([ev] * int(mult))

            # Match either full list with multiplicities OR distinct eigenvalue set
            def _match_multiset(list_a, list_b):
                if len(list_a) != len(list_b):
                    return False
                used = [False] * len(list_b)
                for a_val in list_a:
                    found = False
                    for idx, b_val in enumerate(list_b):
                        if not used[idx] and _scalars_equal(a_val, b_val):
                            used[idx] = True
                            found = True
                            break
                    if not found:
                        return False
                return True

            # Deduplicate proposed for distinct set comparison
            prop_distinct = []
            for p_val in proposed_list:
                if not any(_scalars_equal(p_val, ex) for ex in prop_distinct):
                    prop_distinct.append(p_val)

            exact_mult_match = _match_multiset(proposed_list, true_with_mult)
            distinct_match = _match_multiset(prop_distinct, true_distinct) and (len(proposed_list) == len(prop_distinct))

            actual_strs = [str(sp.simplify(e)) for e in true_with_mult]
            actual_latex = [sp.latex(sp.simplify(e)) for e in true_with_mult]

            if exact_mult_match or distinct_match:
                return {
                    "verified": True,
                    "status": "VERIFIED",
                    "operation": "eigenvalues",
                    "actual_eigenvalues": actual_strs,
                    "actual_eigenvalues_latex": actual_latex,
                    "details": f"Eigenvalues verified exactly: {actual_strs}."
                }
            return {
                "verified": False,
                "status": "INCORRECT_EIGENVALUES",
                "error_type": "INCORRECT_EIGENVALUES",
                "operation": "eigenvalues",
                "actual_eigenvalues": actual_strs,
                "actual_eigenvalues_latex": actual_latex,
                "proposed_eigenvalues": [str(p) for p in proposed_list],
                "details": f"Proposed eigenvalues {[str(p) for p in proposed_list]} do not match exact eigenvalues {actual_strs}."
            }

        elif op in ("determinant", "det"):
            mat = _parse_matrix(claim.get("matrix"))
            if mat.rows != mat.cols:
                return {"verified": False, "status": "UNKNOWN", "reason": "Determinant requires a square matrix"}
            if claim.get("proposed_determinant") is None:
                return {"verified": False, "status": "UNKNOWN", "reason": "Missing proposed_determinant"}
            prop_det = _parse_scalar(claim.get("proposed_determinant"))
            true_det = sp.simplify(mat.det())
            if _scalars_equal(true_det, prop_det):
                return {
                    "verified": True,
                    "status": "VERIFIED",
                    "operation": "determinant",
                    "actual_determinant": str(true_det),
                    "actual_determinant_latex": sp.latex(true_det),
                    "details": f"Determinant verified exactly: det(A) = {true_det}."
                }
            return {
                "verified": False,
                "status": "INCORRECT_DETERMINANT",
                "error_type": "INCORRECT_DETERMINANT",
                "operation": "determinant",
                "actual_determinant": str(true_det),
                "actual_determinant_latex": sp.latex(true_det),
                "proposed_determinant": str(prop_det),
                "details": f"Determinant is {true_det}, not {prop_det}."
            }

        elif op in ("dot_product", "orthogonal", "perpendicular"):
            va = _parse_vector(claim.get("vector_a"))
            vb = _parse_vector(claim.get("vector_b"))
            if len(va) != len(vb):
                return {"verified": False, "status": "DIMENSION_MISMATCH", "error_type": "DIMENSION_MISMATCH", "details": f"Cannot take dot product of vectors of lengths {len(va)} and {len(vb)}."}
            true_dot = sp.simplify(sum(a * b for a, b in zip(va, vb)))
            true_orth = _scalars_equal(true_dot, sp.Integer(0))

            prop_dot_raw = claim.get("proposed_dot_product")
            prop_orth = claim.get("proposed_orthogonal")

            if prop_dot_raw is not None:
                prop_dot = _parse_scalar(prop_dot_raw)
                if not _scalars_equal(true_dot, prop_dot):
                    return {
                        "verified": False,
                        "status": "INCORRECT_DOT_PRODUCT",
                        "error_type": "INCORRECT_DOT_PRODUCT",
                        "actual_dot_product": str(true_dot),
                        "proposed_dot_product": str(prop_dot),
                        "is_orthogonal": true_orth,
                        "details": f"Dot product is {true_dot}, not {prop_dot}."
                    }

            if prop_orth is not None:
                if bool(prop_orth) != true_orth:
                    return {
                        "verified": False,
                        "status": "INCORRECT_ORTHOGONALITY",
                        "error_type": "INCORRECT_ORTHOGONALITY",
                        "actual_dot_product": str(true_dot),
                        "is_orthogonal": true_orth,
                        "details": f"Vectors have dot product {true_dot}, so they are {'orthogonal/perpendicular' if true_orth else 'NOT orthogonal/perpendicular'}."
                    }

            if prop_dot_raw is None and prop_orth is None:
                return {"verified": False, "status": "UNKNOWN", "reason": "Missing proposed_dot_product or proposed_orthogonal"}

            return {
                "verified": True,
                "status": "VERIFIED",
                "operation": op,
                "actual_dot_product": str(true_dot),
                "is_orthogonal": true_orth,
                "details": f"Dot product verified: {true_dot} ({'perpendicular/orthogonal' if true_orth else 'not perpendicular'})."
            }

        elif op in ("cross_product", "cross"):
            va = _parse_vector(claim.get("vector_a"))
            vb = _parse_vector(claim.get("vector_b"))
            vp = _parse_vector(claim.get("proposed_vector"))
            if len(va) != 3 or len(vb) != 3 or len(vp) != 3:
                return {"verified": False, "status": "DIMENSION_MISMATCH", "error_type": "DIMENSION_MISMATCH", "details": "3D cross product requires 3-component vectors."}
            true_cross = [
                sp.simplify(va[1] * vb[2] - va[2] * vb[1]),
                sp.simplify(va[2] * vb[0] - va[0] * vb[2]),
                sp.simplify(va[0] * vb[1] - va[1] * vb[0]),
            ]
            if all(_scalars_equal(t, p) for t, p in zip(true_cross, vp)):
                return {
                    "verified": True,
                    "status": "VERIFIED",
                    "operation": "cross_product",
                    "actual_vector": [str(x) for x in true_cross],
                    "details": f"Cross product verified exactly: ({', '.join(str(x) for x in true_cross)})."
                }
            return {
                "verified": False,
                "status": "INCORRECT_CROSS_PRODUCT",
                "error_type": "INCORRECT_CROSS_PRODUCT",
                "operation": "cross_product",
                "actual_vector": [str(x) for x in true_cross],
                "proposed_vector": [str(x) for x in vp],
                "details": f"Cross product is ({', '.join(str(x) for x in true_cross)}), not ({', '.join(str(x) for x in vp)})."
            }

        elif op in ("matrix_inverse", "inverse"):
            mat = _parse_matrix(claim.get("matrix"))
            prop_inv = _parse_matrix(claim.get("proposed_inverse"))
            if mat.rows != mat.cols or prop_inv.shape != mat.shape:
                return {"verified": False, "status": "INCORRECT_MATRIX_INVERSE", "error_type": "INCORRECT_MATRIX_INVERSE", "details": "Matrix dimensions incompatible for inverse."}
            det_val = sp.simplify(mat.det())
            if _scalars_equal(det_val, sp.Integer(0)):
                return {"verified": False, "status": "SINGULAR_MATRIX", "error_type": "SINGULAR_MATRIX", "details": "Matrix is singular (det = 0) and has no inverse."}
            prod = sp.simplify(mat * prop_inv)
            ident = sp.eye(mat.rows)
            if all(_scalars_equal(prod[r, c], ident[r, c]) for r in range(mat.rows) for c in range(mat.cols)):
                return {
                    "verified": True,
                    "status": "VERIFIED",
                    "operation": "matrix_inverse",
                    "details": "Matrix inverse verified exactly: A * A^(-1) = I."
                }
            actual_inv = sp.simplify(mat.inv())
            return {
                "verified": False,
                "status": "INCORRECT_MATRIX_INVERSE",
                "error_type": "INCORRECT_MATRIX_INVERSE",
                "actual_inverse": [[str(actual_inv[r, c]) for c in range(actual_inv.cols)] for r in range(actual_inv.rows)],
                "details": "Proposed matrix is not the inverse (A * B != I)."
            }

        elif op in ("matrix_multiply", "matrix_product"):
            ma = _parse_matrix(claim.get("matrix_a"))
            mb = _parse_matrix(claim.get("matrix_b"))
            mp = _parse_matrix(claim.get("proposed_product"))
            if ma.cols != mb.rows:
                return {"verified": False, "status": "DIMENSION_MISMATCH", "error_type": "DIMENSION_MISMATCH", "details": f"Cannot multiply {ma.shape} by {mb.shape}."}
            true_prod = sp.simplify(ma * mb)
            if true_prod.shape == mp.shape and all(_scalars_equal(true_prod[r, c], mp[r, c]) for r in range(mp.rows) for c in range(mp.cols)):
                return {
                    "verified": True,
                    "status": "VERIFIED",
                    "operation": "matrix_multiply",
                    "details": "Matrix product verified exactly."
                }
            return {
                "verified": False,
                "status": "INCORRECT_MATRIX_PRODUCT",
                "error_type": "INCORRECT_MATRIX_PRODUCT",
                "actual_product": [[str(true_prod[r, c]) for c in range(true_prod.cols)] for r in range(true_prod.rows)],
                "details": "Proposed matrix product does not match A * B."
            }

        return {"verified": False, "status": "UNKNOWN", "reason": f"Unsupported linear algebra operation: {op}"}
    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}
