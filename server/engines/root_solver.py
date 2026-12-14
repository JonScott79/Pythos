"""
server/engines/root_solver.py

Deterministic Polynomial & Trigonometric-Polynomial Root Solver (SymPy 1.14.0).
Independently computes high-precision real roots, checks domain exclusions,
evaluates original trigonometric/polynomial residuals, and returns verified
general solutions for sine/cosine/tangent substitutions.
"""

import json
import math
import os
import re
import sys
import sympy as sp

_VERIFIER_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "verifier"))
if _VERIFIER_DIR not in sys.path:
    sys.path.insert(0, _VERIFIER_DIR)

from safe_sympify import safe_sympify, validate_payload_strings, UnsafeMathExpressionError
from math_normalize import (
    normalize_math_expr,
    normalize_greek_and_latex_tokens,
    make_base_locals,
)


def _normalize_equation_str(raw: str) -> str:
    s = str(raw or "").strip()
    if "=" in s:
        lhs_raw, rhs_raw = s.split("=", 1)
        return f"{normalize_math_expr(lhs_raw, use_real_domain=True)} = {normalize_math_expr(rhs_raw, use_real_domain=True)}"
    return normalize_math_expr(s, use_real_domain=True)


def _extract_raw_denominators(expr_str: str, x_sym: sp.Symbol):
    """Collects symbolic denominator factors AND implicit trig poles (tan/sec/cot/csc) before cancellation."""
    dens = []
    try:
        loc = {**make_base_locals(), str(x_sym): x_sym}
        raw = safe_sympify(expr_str, locals=loc, evaluate=False)
        for node in sp.preorder_traversal(raw):
            if isinstance(node, sp.Pow):
                exp_val = node.args[1]
                try:
                    if exp_val.is_number and float(exp_val.evalf()) < 0:
                        dens.append(node.args[0])
                except Exception:
                    pass
            elif isinstance(node, (sp.tan, sp.sec)) and node.args and node.args[0].has(x_sym):
                dens.append(sp.cos(node.args[0]))
            elif isinstance(node, (sp.cot, sp.csc)) and node.args and node.args[0].has(x_sym):
                dens.append(sp.sin(node.args[0]))
    except Exception:
        pass
    return dens


def _hits_raw_pole(pt_sym, raw_dens, x_sym: sp.Symbol) -> bool:
    """Returns True if substituting x_sym = pt_sym zeros or blows up any raw denominator / trig pole."""
    for d_e in raw_dens:
        if not d_e.has(x_sym):
            continue
        try:
            dv = d_e.subs(x_sym, pt_sym)
            if dv in (sp.zoo, sp.nan, sp.oo, -sp.oo):
                return True
            dc = complex(sp.N(dv, 25))
            if not (math.isfinite(dc.real) and math.isfinite(dc.imag)) or abs(dc) < 1e-9:
                return True
        except Exception:
            return True
    return False


def _detect_trig_substitution(expr_str: str, var_sym: sp.Symbol):
    """
    Detects if an equation reduces (via expand_trig + Pythagorean identities) to a single-function
    trigonometric polynomial (e.g. cos(2x) = cos(x) +/- 1, sin + csc, cos + sec, tan + cot) and returns:
    dict with fn_name, t_sym, poly_expr, bounds, exclusions, original_expr, expanded_expr.
    """
    loc = {**make_base_locals(), str(var_sym): var_sym}
    orig_expr = safe_sympify(expr_str, locals=loc)
    expr = orig_expr
    # Apply double/multiple-angle trig expansion when multi-angle arguments appear (e.g. cos(2*x), sin(2*x), cos(3*x))
    has_multi_angle = any(
        fn.args and fn.args[0] != var_sym and fn.args[0].has(var_sym)
        for fn in expr.atoms(sp.sin, sp.cos, sp.tan, sp.sec, sp.csc, sp.cot)
    )
    if has_multi_angle:
        try:
            exp_trig = sp.expand_trig(expr)
            if exp_trig is not None and not exp_trig.has(sp.zoo, sp.nan):
                expr = exp_trig
        except Exception:
            pass

    def _try_single_family(cand_expr):
        # Also rewrite sec^2 -> 1 + tan^2 or csc^2 -> 1 + cot^2 if mixed with tan/cot
        c_has_tan = cand_expr.has(sp.tan, sp.cot)
        c_has_sec = cand_expr.has(sp.sec)
        c_has_csc = cand_expr.has(sp.csc)
        if c_has_tan and c_has_sec and not cand_expr.has(sp.sin, sp.cos, sp.csc):
            cand_expr = sp.expand(cand_expr).replace(
                lambda p: isinstance(p, sp.Pow) and p.base == sp.sec(var_sym) and p.exp.is_Integer and p.exp >= 2 and p.exp % 2 == 0,
                lambda p: (1 + sp.tan(var_sym)**2)**(p.exp // 2)
            )
        if c_has_tan and c_has_csc and not cand_expr.has(sp.sin, sp.cos, sp.sec):
            cand_expr = sp.expand(cand_expr).replace(
                lambda p: isinstance(p, sp.Pow) and p.base == sp.csc(var_sym) and p.exp.is_Integer and p.exp >= 2 and p.exp % 2 == 0,
                lambda p: (1 + sp.cot(var_sym)**2)**(p.exp // 2)
            )
        h_sin = cand_expr.has(sp.sin, sp.csc)
        h_cos = cand_expr.has(sp.cos, sp.sec)
        h_tan = cand_expr.has(sp.tan, sp.cot)
        act = sum([1 if h_sin else 0, 1 if h_cos else 0, 1 if h_tan else 0])
        if act != 1 and h_sin and h_cos and not h_tan:
            cand_cos = sp.expand(cand_expr).replace(
                lambda p: isinstance(p, sp.Pow) and p.base == sp.sin(var_sym) and p.exp.is_Integer and p.exp >= 2 and p.exp % 2 == 0,
                lambda p: (1 - sp.cos(var_sym)**2)**(p.exp // 2)
            )
            if not cand_cos.has(sp.sin, sp.csc):
                cand_expr = cand_cos
            else:
                cand_sin = sp.expand(cand_expr).replace(
                    lambda p: isinstance(p, sp.Pow) and p.base == sp.cos(var_sym) and p.exp.is_Integer and p.exp >= 2 and p.exp % 2 == 0,
                    lambda p: (1 - sp.sin(var_sym)**2)**(p.exp // 2)
                )
                if not cand_sin.has(sp.cos, sp.sec):
                    cand_expr = cand_sin
            h_sin = cand_expr.has(sp.sin, sp.csc)
            h_cos = cand_expr.has(sp.cos, sp.sec)
            h_tan = cand_expr.has(sp.tan, sp.cot)
            act = sum([1 if h_sin else 0, 1 if h_cos else 0, 1 if h_tan else 0])
        if act != 1:
            return None
        return cand_expr, h_sin, h_cos, h_tan

    reduced = _try_single_family(expr)
    if reduced is None and expr != orig_expr:
        reduced = _try_single_family(orig_expr)
    if reduced is None:
        return None

    expr, has_sin, has_cos, has_tan = reduced

    t = sp.Symbol("Pythos_t", real=True)
    exclusions = []
    bounds = None
    fn_name = None

    if has_sin:
        fn_name = "sin"
        bounds = (-1.0, 1.0)
        if expr.has(sp.csc):
            exclusions.append(0.0)
        sub_expr = expr.replace(sp.csc(var_sym), 1 / t).replace(sp.sin(var_sym), t)
    elif has_cos:
        fn_name = "cos"
        bounds = (-1.0, 1.0)
        if expr.has(sp.sec):
            exclusions.append(0.0)
        sub_expr = expr.replace(sp.sec(var_sym), 1 / t).replace(sp.cos(var_sym), t)
    else:
        fn_name = "tan"
        bounds = None
        if expr.has(sp.cot):
            exclusions.append(0.0)
        sub_expr = expr.replace(sp.cot(var_sym), 1 / t).replace(sp.tan(var_sym), t)

    if sub_expr.has(var_sym):
        return None

    num, den = sp.fraction(sp.together(sub_expr))
    if den.has(t):
        try:
            for z in sp.real_roots(sp.Poly(den, t)):
                exclusions.append(float(z.evalf(15)))
        except Exception:
            pass

    return {
        "fn_name": fn_name,
        "t_sym": t,
        "poly_expr": sp.expand(num),
        "bounds": bounds,
        "exclusions": sorted(set(round(e, 12) for e in exclusions)),
        "original_expr": orig_expr,
        "reduced_expr": expr,
    }


def _solve_polynomial_real_roots(poly_expr, sym: sp.Symbol):
    poly = sp.Poly(poly_expr, sym)
    roots_sym = sp.real_roots(poly)
    results = []
    # Scale factor for residual tolerance
    coeffs = [abs(float(c.evalf())) for c in poly.all_coeffs()]
    coeff_scale = max(coeffs) if coeffs else 1.0

    for r in roots_sym:
        r_hp = r.evalf(25)
        r_val = float(r_hp)
        if not math.isfinite(r_val):
            continue
        # Independent high-precision residual verification
        res_hp = abs(poly_expr.subs(sym, r_hp).evalf(25))
        tol = max(1e-12, 1e-10 * coeff_scale * max(1.0, abs(r_val) ** poly.degree()))
        if float(res_hp) > tol:
            continue
        existing = next((prev for prev in results if abs(r_val - prev["value_precise"]) < 1e-11), None)
        if existing is not None:
            existing["multiplicity"] = existing.get("multiplicity", 1) + 1
            continue
        results.append({
            "value": float(f"{r_val:.10f}"),
            "value_precise": float(f"{r_val:.12f}"),
            "residual": float(res_hp),
            "multiplicity": 1,
        })
    return results


def solve_equation_roots(payload: dict) -> dict:
    eq_raw = payload.get("equation", "")
    var_name = normalize_greek_and_latex_tokens(str(payload.get("variable", "x") or "x")).strip() or "x"
    if not eq_raw or "=" not in eq_raw:
        return {"status": "FAILED", "error": "Missing equation with '='"}

    try:
        validate_payload_strings(payload)
        norm = _normalize_equation_str(eq_raw)
        lhs_s, rhs_s = [part.strip() for part in norm.split("=", 1)]
        complex_domain = bool(payload.get("complexDomain", False))
        x = sp.Symbol(var_name) if complex_domain else sp.Symbol(var_name, real=True)
        local_map = {**make_base_locals(), var_name: x}
        lhs_expr = safe_sympify(lhs_s, locals=local_map)
        rhs_expr = safe_sympify(rhs_s, locals=local_map)
        diff_expr = sp.simplify(lhs_expr - rhs_expr)
        all_raw_dens = _extract_raw_denominators(lhs_s, x) + _extract_raw_denominators(rhs_s, x)
    except UnsafeMathExpressionError as sec_err:
        return {"status": "FAILED", "error": f"UNSAFE_EXPRESSION: {sec_err}"}
    except Exception as e:
        return {"status": "FAILED", "error": f"Parse error: {e}"}

    # 0a. Algebraic Identity Equation (LHS - RHS ≡ 0 on its domain, e.g. (x^2-1)/(x-1) = x+1 -> all real x != 1)
    if diff_expr == 0:
        raw_dens_id = _extract_raw_denominators(lhs_s, x) + _extract_raw_denominators(rhs_s, x)
        id_poles = []
        for d_expr in raw_dens_id:
            if not d_expr.has(x):
                continue
            try:
                for sol in sp.solve(d_expr, x):
                    val = complex(sol.evalf(20))
                    if abs(val.imag) < 1e-9 and abs(val.real) < 1e12:
                        rv = round(float(val.real), 8)
                        if not any(abs(rv - ep) < 1e-7 for ep in id_poles):
                            id_poles.append(rv)
            except Exception:
                pass
        id_poles.sort()
        pole_strs = [str(int(round(p))) if abs(p - round(p)) < 1e-9 else f"{p:g}" for p in id_poles]
        if pole_strs:
            excl_txt = ", ".join(f"{var_name} != {p}" for p in pole_strs)
            excl_ltx = ",\\; ".join(f"{var_name} \\neq {p}" for p in pole_strs)
            return {
                "status": "VERIFIED",
                "operation": "IDENTITY_EQUATION",
                "isIdentity": True,
                "excluded_poles": id_poles,
                "exactResult": f"ALL_REAL_EXCEPT: {excl_txt}",
                "latexResult": f"\\text{{All real }} {var_name} \\text{{ with }} {excl_ltx}",
                "formattedResult": f"All real {var_name} ({excl_txt})",
            }
        return {
            "status": "VERIFIED",
            "operation": "IDENTITY_EQUATION",
            "isIdentity": True,
            "excluded_poles": [],
            "exactResult": "ALL_REAL",
            "latexResult": f"\\text{{All real }} {var_name}",
            "formattedResult": f"All real {var_name}",
        }

    # 0b. Complex-Domain Root Solving when explicitly requested (e.g. "Solve z^2 + 4z + 13 = 0 over the complex numbers")
    if complex_domain:
        try:
            comp_sols = sp.solve(sp.Eq(lhs_expr, rhs_expr), x)
            valid_comp = []
            for cs in comp_sols:
                try:
                    chk = complex(sp.N(lhs_expr.subs(x, cs) - rhs_expr.subs(x, cs), 25))
                    if math.isfinite(chk.real) and math.isfinite(chk.imag) and abs(chk) < 1e-7:
                        valid_comp.append(sp.simplify(cs))
                except Exception:
                    continue
            if valid_comp:
                def _fmt_complex(s_expr):
                    txt = str(s_expr).replace("*I", "i").replace("I", "i")
                    ltx = sp.latex(s_expr).replace(" i", "i")
                    return txt, ltx
                pairs = [_fmt_complex(c) for c in valid_comp]
                return {
                    "status": "VERIFIED",
                    "operation": "COMPLEX_ROOTS",
                    "complexDomain": True,
                    "symbolic_roots": [p[0] for p in pairs],
                    "exactResult": ", ".join(p[0] for p in pairs),
                    "latexResult": ",\\; ".join(f"{var_name} = {p[1]}" for p in pairs),
                    "formattedResult": ", ".join(f"{var_name} = {p[0]}" for p in pairs),
                }
        except Exception:
            pass

    # Parse optional bounded real interval (e.g. "[0, 2*pi)", "(0, pi]", "[0, 360°)", "0 <= x < 2*pi")
    bounded_interval = None
    angle_unit = str(payload.get("angleUnit") or "radians").lower()
    raw_interval = payload.get("interval")
    if raw_interval and isinstance(raw_interval, str):
        def _parse_iv_endpoint(ep_raw: str):
            nonlocal angle_unit
            s_ep = ep_raw.strip()
            is_deg = bool(re.search(r'°|\^\\circ|\^\{\\circ\}|\\circ|\bdeg(?:rees?)?\b', s_ep, re.IGNORECASE))
            if is_deg:
                angle_unit = "degrees"
            s_ep = re.sub(r'°|\^\\circ|\^\{\\circ\}|\\circ|\bdeg(?:rees?)?\b', '', s_ep, flags=re.IGNORECASE).strip()
            s_ep = normalize_math_expr(s_ep, use_real_domain=True)
            ep_sym = safe_sympify(s_ep, locals=make_base_locals())
            if is_deg:
                ep_sym = sp.simplify(ep_sym * sp.pi / 180)
            return ep_sym

        m_iv = re.match(r'^\s*([(\[])\s*([^,]+)\s*,\s*([^)\]]+)\s*([)\]])\s*$', raw_interval.strip())
        if m_iv:
            try:
                a_sym = _parse_iv_endpoint(m_iv.group(2))
                b_sym = _parse_iv_endpoint(m_iv.group(3))
                if float(sp.N(a_sym, 15)) < float(sp.N(b_sym, 15)):
                    bounded_interval = sp.Interval(a_sym, b_sym, left_open=(m_iv.group(1) == '('), right_open=(m_iv.group(4) == ')'))
            except Exception:
                bounded_interval = None

    has_trig_expr = diff_expr.has(sp.sin, sp.cos, sp.tan, sp.csc, sp.sec, sp.cot)
    has_log_abs_rad = (
        diff_expr.has(sp.log, sp.Abs) or
        any(isinstance(n, sp.Pow) and isinstance(n.exp, sp.Rational) and n.exp.q % 2 == 0 and n.base.has(x) for n in sp.preorder_traversal(diff_expr))
    )

    # 1. Exact Symbolic Trigonometric-Polynomial Substitution (handles cos(2x)=cos(x)+/-1, sin^2/cos^2/tan^2, bounded & unbounded!)
    if has_trig_expr and not has_log_abs_rad:
        trig_info = None
        try:
            trig_info = _detect_trig_substitution(f"({lhs_s}) - ({rhs_s})", x)
        except Exception:
            trig_info = None

        if trig_info is not None:
            t = trig_info["t_sym"]
            poly_expr = trig_info["poly_expr"]
            all_roots = _solve_polynomial_real_roots(poly_expr, t)
            bounds = trig_info["bounds"]
            exclusions = trig_info["exclusions"]
            fn_name = trig_info["fn_name"]
            orig_expr = trig_info["original_expr"]

            # Compute clean real symbolic roots (linear/quadratic radicals or clean factorable degree 3-4 roots;
            # reject casus-irreducibilis Cardano expressions containing imaginary unit I or CRootOf!)
            exact_t_roots = []
            try:
                p_t = sp.Poly(poly_expr, t)
                if 1 <= p_t.degree() <= 4:
                    for sr in sp.solve(poly_expr, t):
                        try:
                            if sr.has(sp.I, sp.CRootOf):
                                continue
                            cv = complex(sp.N(sr, 25))
                            if math.isfinite(cv.real) and abs(cv.imag) < 1e-11:
                                sr_s = sp.simplify(sr)
                                if sr_s.has(sp.I, sp.CRootOf):
                                    continue
                                if p_t.degree() >= 3 and sp.count_ops(sr_s) > 12:
                                    continue
                                if not any(abs(cv.real - prev[1]) < 1e-10 for prev in exact_t_roots):
                                    exact_t_roots.append((sr_s, cv.real))
                        except Exception:
                            continue
            except Exception:
                exact_t_roots = []

            def _match_exact_t(val_f: float):
                for sr_s, rv in exact_t_roots:
                    if abs(rv - val_f) < 1e-9:
                        return sr_s
                return None

            admissible = []
            excluded = []
            excluded_candidates_meta = []
            for r in all_roots:
                v = r["value_precise"]
                exact_t = _match_exact_t(v)
                r_enriched = {**r, "exact_sym": exact_t}
                if any(abs(v - ex) < 1e-9 for ex in exclusions):
                    excluded.append({**r_enriched, "reason": "domain_exclusion"})
                    t_disp = str(exact_t) if exact_t is not None else f"{v:g}"
                    excluded_candidates_meta.append({
                        "value": f"{fn_name}({var_name}) = {t_disp}",
                        "latex": f"\\{fn_name}({var_name}) = {sp.latex(exact_t) if exact_t is not None else t_disp}",
                        "reason": "excluded by denominator/reciprocal trig domain"
                    })
                    continue
                if bounds is not None and (v < bounds[0] - 1e-12 or v > bounds[1] + 1e-12):
                    excluded.append({**r_enriched, "reason": f"outside_range_[{bounds[0]},{bounds[1]}]"})
                    t_disp = str(exact_t) if exact_t is not None else f"{v:g}"
                    excluded_candidates_meta.append({
                        "value": f"{fn_name}({var_name}) = {t_disp}",
                        "latex": f"\\{fn_name}({var_name}) = {sp.latex(exact_t) if exact_t is not None else t_disp}",
                        "reason": f"outside the real range [-1, 1] of {fn_name}({var_name}) (approx {v:.4f})"
                    })
                    continue
                admissible.append(r_enriched)

            k_sym = sp.Symbol("k", integer=True)
            # Build exact periodic families: list of (base_sym, period_sym, display_str, display_latex, principal_f, period_str)
            periodic_branches = []
            exact_terms_out = []
            latex_terms_out = []
            general_solutions = []

            def _is_special_angle_val(exact_sym):
                if exact_sym is None:
                    return False
                try:
                    return exact_sym in (
                        sp.Integer(0), sp.Integer(1), sp.Integer(-1),
                        sp.Rational(1, 2), sp.Rational(-1, 2),
                        sp.sqrt(2) / 2, -sp.sqrt(2) / 2,
                        sp.sqrt(3) / 2, -sp.sqrt(3) / 2,
                        sp.sqrt(3), -sp.sqrt(3), sp.sqrt(3) / 3, -sp.sqrt(3) / 3,
                    )
                except Exception:
                    return False

            for r in admissible:
                v = max(-1.0, min(1.0, r["value_precise"])) if bounds else r["value_precise"]
                exact_t = r["exact_sym"]
                if exact_t is not None:
                    if fn_name == "cos":
                        if exact_t == 0:
                            # Merged canonical family: pi/2 + k*pi
                            fam_specs = [(sp.pi / 2, sp.pi, f"pi/2 + k*pi", r"\frac{\pi}{2} + k\pi", "k*pi")]
                        elif exact_t == 1:
                            fam_specs = [(sp.Integer(0), 2 * sp.pi, "2*k*pi", r"2k\pi", "2*k*pi")]
                        elif exact_t == -1:
                            fam_specs = [(sp.pi, 2 * sp.pi, "pi + 2*k*pi", r"\pi + 2k\pi", "2*k*pi")]
                        else:
                            a_sym = sp.simplify(sp.acos(exact_t))
                            a_str = str(a_sym).replace("acos(", "arccos(")
                            a_ltx = sp.latex(a_sym).replace(r"\operatorname{acos}", r"\arccos")
                            fam_specs = [
                                (a_sym, 2 * sp.pi, f"{a_str} + 2*k*pi", f"{a_ltx} + 2k\\pi", "2*k*pi"),
                                (sp.simplify(2 * sp.pi - a_sym), 2 * sp.pi, f"-{a_str} + 2*k*pi", f"-{a_ltx} + 2k\\pi", "2*k*pi"),
                            ]
                            # Compact +/- display when both branches survive pole check
                            fam_specs = [("PM_PAIR", a_sym, sp.simplify(2 * sp.pi - a_sym), 2 * sp.pi, a_str, a_ltx, "2*k*pi")]
                    elif fn_name == "sin":
                        if exact_t == 0:
                            fam_specs = [(sp.Integer(0), sp.pi, "k*pi", r"k\pi", "k*pi")]
                        elif exact_t == 1:
                            fam_specs = [(sp.pi / 2, 2 * sp.pi, "pi/2 + 2*k*pi", r"\frac{\pi}{2} + 2k\pi", "2*k*pi")]
                        elif exact_t == -1:
                            fam_specs = [(3 * sp.pi / 2, 2 * sp.pi, "3*pi/2 + 2*k*pi", r"\frac{3\pi}{2} + 2k\pi", "2*k*pi")]
                        else:
                            a_sym = sp.simplify(sp.asin(exact_t))
                            a1_sym = a_sym if float(sp.N(a_sym, 20)) >= -1e-12 else sp.simplify(a_sym + 2 * sp.pi)
                            a2_sym = sp.simplify(sp.pi - a_sym)
                            a1_str = str(a1_sym).replace("asin(", "arcsin(")
                            a2_str = str(a2_sym).replace("asin(", "arcsin(")
                            a1_ltx = sp.latex(a1_sym).replace(r"\operatorname{asin}", r"\arcsin")
                            a2_ltx = sp.latex(a2_sym).replace(r"\operatorname{asin}", r"\arcsin")
                            fam_specs = [
                                (a1_sym, 2 * sp.pi, f"{a1_str} + 2*k*pi", f"{a1_ltx} + 2k\\pi", "2*k*pi"),
                                (a2_sym, 2 * sp.pi, f"{a2_str} + 2*k*pi", f"{a2_ltx} + 2k\\pi", "2*k*pi"),
                            ]
                    else:
                        a_sym = sp.simplify(sp.atan(exact_t))
                        a_str = str(a_sym).replace("atan(", "arctan(")
                        a_ltx = sp.latex(a_sym).replace(r"\operatorname{atan}", r"\arctan")
                        fam_specs = [(a_sym, sp.pi, f"{a_str} + k*pi", f"{a_ltx} + k\\pi", "k*pi")]

                    for spec in fam_specs:
                        if spec[0] == "PM_PAIR":
                            _, a_pos, a_neg_mod, per_s, a_str, a_ltx, per_str = spec
                            pos_ok = (not _hits_raw_pole(a_pos, all_raw_dens, x)) and abs(complex(sp.N(orig_expr.subs(x, a_pos), 20))) < 1e-7
                            neg_ok = (not _hits_raw_pole(a_neg_mod, all_raw_dens, x)) and abs(complex(sp.N(orig_expr.subs(x, a_neg_mod), 20))) < 1e-7
                            if pos_ok:
                                periodic_branches.append((a_pos, per_s))
                                general_solutions.append({
                                    "principal_rad": float(f"{float(sp.N(a_pos, 15)):.8f}"),
                                    "exact_principal": a_str,
                                    "period": per_str,
                                    "formatted": f"{a_str} + {per_str}",
                                    "trig_residual": abs(complex(sp.N(orig_expr.subs(x, a_pos), 20))),
                                })
                            if neg_ok:
                                periodic_branches.append((a_neg_mod, per_s))
                                general_solutions.append({
                                    "principal_rad": float(f"{float(sp.N(a_neg_mod, 15)):.8f}"),
                                    "exact_principal": f"-{a_str}",
                                    "period": per_str,
                                    "formatted": f"-{a_str} + {per_str}",
                                    "trig_residual": abs(complex(sp.N(orig_expr.subs(x, a_neg_mod), 20))),
                                })
                            if pos_ok and neg_ok:
                                exact_terms_out.append(f"±{a_str} + {per_str}")
                                latex_terms_out.append(f"\\pm {a_ltx} + 2k\\pi")
                            elif pos_ok:
                                exact_terms_out.append(f"{a_str} + {per_str}")
                                latex_terms_out.append(f"{a_ltx} + 2k\\pi")
                            elif neg_ok:
                                exact_terms_out.append(f"-{a_str} + {per_str}")
                                latex_terms_out.append(f"-{a_ltx} + 2k\\pi")
                        else:
                            b_sym, per_s, d_str, d_ltx, per_str = spec
                            if _hits_raw_pole(b_sym, all_raw_dens, x) or _hits_raw_pole(b_sym + per_s, all_raw_dens, x):
                                continue
                            res_b = abs(complex(sp.N(orig_expr.subs(x, b_sym), 20)))
                            if res_b < 1e-7:
                                periodic_branches.append((b_sym, per_s))
                                exact_terms_out.append(d_str)
                                latex_terms_out.append(d_ltx)
                                general_solutions.append({
                                    "principal_rad": float(f"{float(sp.N(b_sym, 15)):.8f}"),
                                    "exact_principal": str(b_sym),
                                    "period": per_str,
                                    "formatted": d_str,
                                    "trig_residual": res_b,
                                })
                else:
                    # High-degree irreducible polynomial fallback (numeric)
                    if fn_name == "sin":
                        a1 = math.asin(v)
                        if a1 < 0:
                            a1 += 2 * math.pi
                        a2 = (math.pi - a1) % (2 * math.pi)
                        cands = sorted(set([round(a1, 10), round(a2, 10)]))
                        per_s, per_str = 2 * sp.pi, "2*k*pi"
                    elif fn_name == "cos":
                        a1 = math.acos(v)
                        a2 = (2 * math.pi - a1) % (2 * math.pi)
                        cands = sorted(set([round(a1, 10), round(a2, 10)]))
                        per_s, per_str = 2 * sp.pi, "2*k*pi"
                    else:
                        a1 = math.atan(v)
                        if a1 < 0:
                            a1 += math.pi
                        cands = [round(a1, 10)]
                        per_s, per_str = sp.pi, "k*pi"
                    for ang in cands:
                        if _hits_raw_pole(sp.Float(ang, 20), all_raw_dens, x):
                            continue
                        orig_res = abs(complex(orig_expr.subs(x, ang).evalf(20)))
                        if orig_res < 1e-7:
                            periodic_branches.append((sp.Float(ang, 15), per_s))
                            f_str = f"{ang:.8f} + {per_str}"
                            exact_terms_out.append(f_str)
                            latex_terms_out.append(f_str)
                            general_solutions.append({
                                "principal_rad": float(f"{ang:.8f}"),
                                "period": per_str,
                                "formatted": f_str,
                                "trig_residual": orig_res,
                            })

            # If a bounded interval was requested (e.g. [0, 2*pi)), project exact periodic branches onto bounded_interval!
            if bounded_interval is not None:
                a_f = float(sp.N(bounded_interval.start, 25))
                b_f = float(sp.N(bounded_interval.end, 25))
                iv_syms = []
                iv_vals = []
                for base_s, per_s in periodic_branches:
                    per_f = float(sp.N(per_s, 25))
                    base_f = float(sp.N(base_s, 25))
                    k_min = int(math.floor((a_f - base_f) / per_f)) - 1
                    k_max = int(math.ceil((b_f - base_f) / per_f)) + 1
                    for k_i in range(k_min, k_max + 1):
                        cand_s = sp.simplify(base_s + k_i * per_s)
                        cand_f = float(sp.N(cand_s, 25))
                        if (cand_f <= a_f + 1e-9 if bounded_interval.left_open else cand_f < a_f - 1e-9):
                            continue
                        if (cand_f >= b_f - 1e-9 if bounded_interval.right_open else cand_f > b_f + 1e-9):
                            continue
                        if _hits_raw_pole(cand_s, all_raw_dens, x):
                            continue
                        if abs(complex(sp.N(orig_expr.subs(x, cand_s), 20))) > 1e-7:
                            continue
                        if not any(abs(cand_f - prev) < 1e-8 for prev in iv_vals):
                            iv_vals.append(cand_f)
                            iv_syms.append(cand_s)
                paired = sorted(zip(iv_vals, iv_syms), key=lambda p: p[0])
                iv_vals = [p[0] for p in paired]
                iv_syms = [p[1] for p in paired]
                sym_strs = [str(s).replace("acos(", "arccos(").replace("asin(", "arcsin(").replace("atan(", "arctan(") for s in iv_syms]
                ltx_strs = [sp.latex(s).replace(r"\operatorname{acos}", r"\arccos").replace(r"\operatorname{asin}", r"\arcsin").replace(r"\operatorname{atan}", r"\arctan") for s in iv_syms]
                return {
                    "status": "VERIFIED",
                    "operation": "EXACT_SYMBOLIC_ROOTS",
                    "substitution": f"t = {fn_name}({var_name})",
                    "polynomial": f"{str(poly_expr).replace('Pythos_t', 't')} = 0",
                    "roots": [round(v, 8) for v in iv_vals],
                    "symbolic_roots": sym_strs,
                    "exactResult": ", ".join(sym_strs) if sym_strs else "NO_REAL_SOLUTION",
                    "latexResult": ",\\; ".join(f"{var_name} = {ls}" for ls in ltx_strs) if ltx_strs else "\\text{No solution}",
                    "formattedResult": ", ".join(f"{var_name} = {ss}" for ss in sym_strs) if sym_strs else "No real solution",
                    **({"excludedCandidates": excluded_candidates_meta} if excluded_candidates_meta else {}),
                }

            poly_clean = str(poly_expr).replace("Pythos_t", "t")
            deriv_steps = [
                f"Rewrite equation in terms of {fn_name}({var_name}): {str(trig_info['reduced_expr'])} = 0",
                f"Substitute t = {fn_name}({var_name}): {poly_clean} = 0",
            ]
            if excluded_candidates_meta:
                for ec in excluded_candidates_meta:
                    deriv_steps.append(f"Reject {ec['value']} ({ec['reason']})")

            return {
                "status": "VERIFIED",
                "operation": "TRIG_POLYNOMIAL_ROOTS",
                "substitution": f"t = {fn_name}({var_name})",
                "polynomial": f"{poly_clean} = 0",
                "exclusions": [f"t != {e:g}" for e in exclusions],
                "all_polynomial_roots": [round(r["value_precise"], 8) for r in all_roots],
                "admissible_t_roots": [round(r["value_precise"], 8) for r in admissible],
                "excluded_t_roots": [round(r["value_precise"], 8) for r in excluded],
                "general_solutions": general_solutions,
                "derivationSteps": deriv_steps,
                "exactResult": ", ".join(exact_terms_out) if exact_terms_out else "NO_REAL_SOLUTION",
                "latexResult": (",\\; ".join(f"{var_name} = {lt}" for lt in latex_terms_out) + ",\\; k \\in \\mathbb{Z}") if latex_terms_out else "\\text{No solution}",
                "formattedResult": (", ".join(f"{var_name} = {et}" for et in exact_terms_out) + " (k ∈ Z)") if exact_terms_out else "No real solution",
                **({"excludedCandidates": excluded_candidates_meta} if excluded_candidates_meta else {}),
            }

    # 1a. General SymPy Solveset for bounded-interval trig, radical, logarithmic, and absolute-value equations
    is_non_poly_or_bounded_trig = (
        (bounded_interval is not None and has_trig_expr) or
        has_log_abs_rad
    )
    if is_non_poly_or_bounded_trig:
        try:
            sol_candidates = []
            if has_trig_expr and bounded_interval is not None:
                # Always solve over S.Reals first and intersect with bounded_interval (fixes SymPy 1.14.0 Interval EmptySet bug!)
                ss_real = sp.solveset(sp.Eq(lhs_expr, rhs_expr), x, domain=sp.S.Reals)
                ss = bounded_interval.intersect(ss_real) if not isinstance(ss_real, sp.ConditionSet) else sp.solveset(sp.Eq(lhs_expr, rhs_expr), x, domain=bounded_interval)
            else:
                dom = bounded_interval if bounded_interval is not None else sp.S.Reals
                ss = sp.solveset(sp.Eq(lhs_expr, rhs_expr), x, domain=dom)
            if isinstance(ss, sp.FiniteSet):
                sol_candidates = list(ss)
            elif not has_trig_expr:
                sol_candidates = sp.solve(sp.Eq(lhs_expr, rhs_expr), x)

            # Collect unsimplified real-domain constraints (denominators, logs, even roots)
            raw_dens_g = _extract_raw_denominators(lhs_s, x) + _extract_raw_denominators(rhs_s, x)
            raw_logs_g = []
            raw_sqrts_g = []
            for side_txt in (lhs_s, rhs_s):
                try:
                    raw_node = safe_sympify(side_txt, locals=local_map, evaluate=False)
                    for atom in sp.preorder_traversal(raw_node):
                        if isinstance(atom, sp.log) and len(atom.args) == 1 and atom.args[0].has(x):
                            raw_logs_g.append(atom.args[0])
                        elif isinstance(atom, sp.Pow) and isinstance(atom.exp, sp.Rational) and atom.exp.q % 2 == 0 and atom.base.has(x):
                            raw_sqrts_g.append(atom.base)
                except Exception:
                    pass

            valid_syms = []
            valid_vals = []
            for sc in sol_candidates:
                try:
                    c_v = complex(sp.N(sc, 25))
                    if not (math.isfinite(c_v.real) and math.isfinite(c_v.imag)) or abs(c_v.imag) > 1e-10:
                        continue
                    rv = c_v.real
                    if bounded_interval is not None:
                        af = float(sp.N(bounded_interval.start, 25))
                        bf = float(sp.N(bounded_interval.end, 25))
                        if (rv <= af + 1e-9 if bounded_interval.left_open else rv < af - 1e-9):
                            continue
                        if (rv >= bf - 1e-9 if bounded_interval.right_open else rv > bf + 1e-9):
                            continue
                    if any(abs(complex(d.subs(x, sc).evalf(20))) < 1e-9 for d in raw_dens_g if d.has(x)):
                        continue
                    if any(abs(complex(sp.N(la.subs(x, sc), 20)).imag) > 1e-9 or complex(sp.N(la.subs(x, sc), 20)).real <= 1e-12 for la in raw_logs_g):
                        continue
                    if any(abs(complex(sp.N(sa.subs(x, sc), 20)).imag) > 1e-9 or complex(sp.N(sa.subs(x, sc), 20)).real < -1e-9 for sa in raw_sqrts_g):
                        continue
                    exact_chk = None
                    try:
                        exact_chk = sp.simplify(sp.sqrtdenest(lhs_expr.subs(x, sc) - rhs_expr.subs(x, sc)))
                    except Exception:
                        exact_chk = None
                    if exact_chk is not None and exact_chk == 0:
                        pass
                    else:
                        chk = complex(sp.N(lhs_expr.subs(x, sc) - rhs_expr.subs(x, sc), 25))
                        if abs(chk) > 1e-7:
                            continue
                    if not any(abs(rv - prev) < 1e-9 for prev in valid_vals):
                        valid_syms.append(sp.simplify(sc))
                        valid_vals.append(rv)
                except Exception:
                    continue

            # Compute exact real domain (intersecting denom != 0, log > 0, even roots >= 0) and excluded algebraic candidates
            real_domain_str = None
            real_domain_latex = None
            excluded_candidates = []
            try:
                real_dom = sp.S.Reals if bounded_interval is None else bounded_interval
                for d_g in raw_dens_g:
                    if d_g.has(x):
                        d_zeros = sp.solveset(sp.Eq(d_g, 0), x, domain=sp.S.Reals)
                        if not isinstance(d_zeros, sp.ConditionSet):
                            real_dom = real_dom - d_zeros
                for la in raw_logs_g:
                    if la.has(x):
                        la_dom = sp.solveset(la > 0, x, domain=sp.S.Reals)
                        if not isinstance(la_dom, sp.ConditionSet):
                            real_dom = real_dom.intersect(la_dom)
                for sa in raw_sqrts_g:
                    if sa.has(x):
                        sa_dom = sp.solveset(sa >= 0, x, domain=sp.S.Reals)
                        if not isinstance(sa_dom, sp.ConditionSet):
                            real_dom = real_dom.intersect(sa_dom)
                if not isinstance(real_dom, sp.ConditionSet):
                    real_domain_latex = sp.latex(real_dom)
                    if isinstance(real_dom, sp.Interval) and real_dom.end is sp.oo and real_dom.start.is_number:
                        op_str = ">" if real_dom.left_open else ">="
                        real_domain_str = f"{var_name} {op_str} {real_dom.start}"
                    else:
                        real_domain_str = str(real_dom)
            except Exception:
                pass

            # Surface denominator poles and candidate algebraic roots that solve log-stripped / squared form
            # (using check=False so extraneous roots and canceled holes are preserved and explained).
            try:
                alg_cands = []
                for d_g in raw_dens_g:
                    if d_g.has(x):
                        try:
                            alg_cands.extend(sp.solve(sp.Eq(d_g, 0), x))
                        except Exception:
                            pass
                if getattr(lhs_expr, "func", None) == sp.log and getattr(rhs_expr, "func", None) == sp.log and len(lhs_expr.args) == 1 and len(rhs_expr.args) == 1:
                    alg_cands.extend(sp.solve(sp.Eq(lhs_expr.args[0], rhs_expr.args[0]), x, check=False))
                else:
                    try:
                        alg_cands.extend(sp.solve(sp.Eq(lhs_expr, rhs_expr), x, check=False))
                    except Exception:
                        alg_cands.extend(sp.solve(sp.Eq(lhs_expr, rhs_expr), x))
                seen_excl_vals = []
                for ac in alg_cands:
                    try:
                        ac_c = complex(sp.N(ac, 20))
                        if not (math.isfinite(ac_c.real) and math.isfinite(ac_c.imag)) or abs(ac_c.imag) > 1e-9:
                            continue
                        ac_r = ac_c.real
                        if any(abs(ac_r - vv) < 1e-9 for vv in valid_vals):
                            continue
                        if any(abs(ac_r - ev) < 1e-9 for ev in seen_excl_vals):
                            continue
                        reason = None
                        if any(abs(complex(sp.N(d.subs(x, ac), 15))) < 1e-9 for d in raw_dens_g if d.has(x)):
                            reason = "division by zero in original equation (canceling a common factor does not restore this point)"
                        elif any(abs(complex(sp.N(la.subs(x, ac), 15)).imag) > 1e-9 or complex(sp.N(la.subs(x, ac), 15)).real <= 1e-12 for la in raw_logs_g):
                            reason = "makes logarithm argument <= 0 (ln(0) or negative log is undefined)"
                        elif any(abs(complex(sp.N(sa.subs(x, ac), 15)).imag) > 1e-9 or complex(sp.N(sa.subs(x, ac), 15)).real < -1e-9 for sa in raw_sqrts_g):
                            reason = "makes even-root radicand negative"
                        else:
                            # Valid in domain, check whether it actually fails the original equation (extraneous squared candidate)
                            lhs_sub = sp.simplify(sp.sqrtdenest(lhs_expr.subs(x, ac)))
                            rhs_sub = sp.simplify(sp.sqrtdenest(rhs_expr.subs(x, ac)))
                            diff_sub = sp.simplify(sp.sqrtdenest(lhs_sub - rhs_sub))
                            if diff_sub != 0:
                                reason = f"extraneous root (valid in domain, but substitution yields {lhs_sub} != {rhs_sub})"
                        if reason:
                            seen_excl_vals.append(ac_r)
                            sim_ac = sp.simplify(ac)
                            excluded_candidates.append({
                                "value": str(sim_ac),
                                "latex": sp.latex(sim_ac),
                                "reason": reason
                            })
                    except Exception:
                        continue
            except Exception:
                pass

            paired = sorted(zip(valid_vals, valid_syms), key=lambda p: p[0])
            valid_vals = [p[0] for p in paired]
            valid_syms = [p[1] for p in paired]
            if valid_syms or isinstance(ss, sp.FiniteSet) or ss is sp.EmptySet:
                latex_sols = ",\\; ".join(f"{var_name} = {sp.latex(s)}" for s in valid_syms) if valid_syms else "\\text{No solution}"
                return {
                    "status": "VERIFIED",
                    "operation": "EXACT_SYMBOLIC_ROOTS",
                    "roots": [round(v, 8) for v in valid_vals],
                    "symbolic_roots": [str(s) for s in valid_syms],
                    "exactResult": ", ".join(str(s) for s in valid_syms) if valid_syms else "NO_REAL_SOLUTION",
                    "latexResult": latex_sols,
                    "formattedResult": ", ".join(f"{var_name} = {s}" for s in valid_syms) if valid_syms else "No real solution",
                    **({"realDomain": real_domain_str, "realDomainLatex": real_domain_latex} if real_domain_str else {}),
                    **({"excludedCandidates": excluded_candidates} if excluded_candidates else {}),
                }
        except Exception:
            pass

    # 1b. General Trigonometric Solveset (mixed families like sin(x)cos(x)=sqrt(2)/4, sin(x)+cos(x)=2, or pole-excluded sin(2x)/sin(x)=2)
    if has_trig_expr:
        try:
            ss_real = sp.solveset(sp.Eq(lhs_expr, rhs_expr), x, domain=sp.S.Reals)
            ss_t = bounded_interval.intersect(ss_real) if (bounded_interval is not None and not isinstance(ss_real, sp.ConditionSet)) else ss_real
            if ss_t is sp.EmptySet or (isinstance(ss_t, sp.FiniteSet) and len(ss_t) == 0):
                return {
                    "status": "VERIFIED",
                    "operation": "TRIG_SOLVESET_GENERAL",
                    "general_solutions": [],
                    "exactResult": "NO_REAL_SOLUTION",
                    "latexResult": "\\text{No solution}",
                    "formattedResult": "No real solution",
                }
            branches = list(ss_t.args) if isinstance(ss_t, sp.Union) else [ss_t]
            gen_sols = []
            exact_terms = []
            latex_terms = []
            excluded_pole_branches = []
            saw_known_branch = False
            for br in branches:
                if isinstance(br, sp.ImageSet) and br.base_sets == (sp.S.Integers,) and hasattr(br.lamda, "variables") and len(br.lamda.variables) == 1:
                    saw_known_branch = True
                    n_sym = br.lamda.variables[0]
                    k_sym = sp.Symbol("k", integer=True)
                    expr_n = sp.simplify(br.lamda.expr)
                    p0 = sp.simplify(expr_n.subs(n_sym, 0))
                    p1 = sp.simplify(expr_n.subs(n_sym, 1))
                    pm1 = sp.simplify(expr_n.subs(n_sym, -1))
                    # Reject branches where candidate points hit an original denominator / trig pole (e.g. sin(2x)/sin(x) = 2 at 2*pi*k!)
                    if _hits_raw_pole(p0, all_raw_dens, x) and _hits_raw_pole(p1, all_raw_dens, x) and _hits_raw_pole(pm1, all_raw_dens, x):
                        expr_k_ex = sp.simplify(expr_n.subs(n_sym, k_sym))
                        excluded_pole_branches.append({
                            "value": f"{var_name} = {expr_k_ex}",
                            "latex": f"{var_name} = {sp.latex(expr_k_ex)}",
                            "reason": "division by zero / undefined pole in original equation"
                        })
                        continue
                    if _hits_raw_pole(p0, all_raw_dens, x):
                        continue
                    lv0 = lhs_expr.subs(x, p0)
                    rv0 = rhs_expr.subs(x, p0)
                    if lv0 in (sp.zoo, sp.nan, sp.oo, -sp.oo) or rv0 in (sp.zoo, sp.nan, sp.oo, -sp.oo):
                        continue
                    res0 = abs(complex(sp.N(lv0 - rv0, 20)))
                    if res0 < 1e-7:
                        step = sp.simplify(p1 - p0)
                        expr_k = sp.simplify(expr_n.subs(n_sym, k_sym))
                        exact_terms.append(f"{var_name} = {expr_k}")
                        latex_terms.append(f"{var_name} = {sp.latex(expr_k)}")
                        gen_sols.append({
                            "principal_rad": float(f"{float(sp.N(p0, 15)):.8f}"),
                            "period": str(step * k_sym),
                            "formatted": str(expr_k),
                            "trig_residual": res0,
                        })
                elif isinstance(br, sp.FiniteSet):
                    saw_known_branch = True
                    for item in br:
                        if _hits_raw_pole(item, all_raw_dens, x):
                            s_ex = sp.simplify(item)
                            excluded_pole_branches.append({
                                "value": str(s_ex),
                                "latex": sp.latex(s_ex),
                                "reason": "division by zero / undefined pole in original equation"
                            })
                            continue
                        lv_i = lhs_expr.subs(x, item)
                        rv_i = rhs_expr.subs(x, item)
                        if lv_i in (sp.zoo, sp.nan, sp.oo, -sp.oo) or rv_i in (sp.zoo, sp.nan, sp.oo, -sp.oo):
                            continue
                        res_i = abs(complex(sp.N(lv_i - rv_i, 20)))
                        if res_i < 1e-7:
                            s_item = sp.simplify(item)
                            exact_terms.append(f"{var_name} = {s_item}")
                            latex_terms.append(f"{var_name} = {sp.latex(s_item)}")
            if exact_terms:
                return {
                    "status": "VERIFIED",
                    "operation": "TRIG_SOLVESET_GENERAL",
                    "general_solutions": gen_sols,
                    "exactResult": ", ".join(exact_terms),
                    "latexResult": ",\\; ".join(latex_terms) + (",\\; k \\in \\mathbb{Z}" if gen_sols else ""),
                    "formattedResult": ", ".join(exact_terms) + (" (k ∈ Z)" if gen_sols else ""),
                    **({"excludedCandidates": excluded_pole_branches} if excluded_pole_branches else {}),
                }
            if saw_known_branch and excluded_pole_branches:
                return {
                    "status": "VERIFIED",
                    "operation": "TRIG_SOLVESET_GENERAL",
                    "general_solutions": [],
                    "exactResult": "NO_REAL_SOLUTION",
                    "latexResult": "\\text{No solution}",
                    "formattedResult": "No real solution",
                    "excludedCandidates": excluded_pole_branches,
                }
        except Exception:
            pass
        return {
            "status": "UNSOLVED",
            "error": "Trigonometric equation could not be solved in elementary closed form",
        }

    # 2. Direct polynomial / rational equation (strict pole exclusion + parametric symbolic fallback)
    try:
        raw_dens = _extract_raw_denominators(lhs_s, x) + _extract_raw_denominators(rhs_s, x)
        num, den = sp.fraction(sp.together(diff_expr))
        if den != 1:
            raw_dens.append(den)
        extra_params = sorted([s for s in num.free_symbols if s != x], key=lambda s: s.name)
        if extra_params:
            param_sols = sp.solve(sp.expand(num), x)
            valid_param_sols = []
            for ps in param_sols:
                try:
                    if sp.simplify(diff_expr.subs(x, ps)) == 0:
                        valid_param_sols.append(sp.simplify(ps))
                except Exception:
                    continue
            if valid_param_sols:
                return {
                    "status": "VERIFIED",
                    "operation": "PARAMETRIC_SYMBOLIC_ROOTS",
                    "parameters": [p.name for p in extra_params],
                    "symbolic_roots": [str(s) for s in valid_param_sols],
                    "exactResult": ", ".join(str(s) for s in valid_param_sols),
                    "latexResult": ",\\; ".join(f"{var_name} = {sp.latex(s)}" for s in valid_param_sols),
                    "formattedResult": ", ".join(f"{var_name} = {s}" for s in valid_param_sols),
                }
        all_roots = _solve_polynomial_real_roots(sp.expand(num), x)
        roots = []
        excluded_poles = []
        for r in all_roots:
            rv = r["value_precise"]
            is_pole = False
            for d_expr in raw_dens:
                try:
                    d_val = d_expr.subs(x, rv).evalf(20)
                    if d_val in (sp.zoo, sp.nan, sp.oo, -sp.oo) or abs(complex(d_val)) < 1e-8:
                        is_pole = True
                        break
                except Exception:
                    is_pole = True
                    break
            if is_pole:
                excluded_poles.append(round(rv, 8))
            else:
                roots.append(r)

        # Also extract real zeros directly from uncancelled raw denominators (e.g. (x^2-4)/(x-2)=0 -> pole x=2)
        for d_expr in raw_dens:
            if not d_expr.has(x):
                continue
            try:
                if d_expr.is_polynomial(x):
                    d_roots = _solve_polynomial_real_roots(sp.expand(d_expr), x)
                    for dr in d_roots:
                        excluded_poles.append(round(dr["value_precise"], 8))
                else:
                    for sol in sp.solve(d_expr, x):
                        try:
                            val = complex(sol.evalf(20))
                            if abs(val.imag) < 1e-9 and abs(val.real) < 1e12:
                                excluded_poles.append(round(float(val.real), 8))
                        except Exception:
                            pass
            except Exception:
                pass

        # Deduplicate poles and re-filter roots against any newly discovered poles within tolerance
        dedup_poles = []
        for p in sorted(excluded_poles):
            if not any(abs(p - ep) < 1e-7 for ep in dedup_poles):
                dedup_poles.append(p)
        excluded_poles = dedup_poles
        roots = [r for r in roots if not any(abs(r["value_precise"] - ep) < 1e-7 for ep in excluded_poles)]

        def _format_clean_root(v: float) -> tuple[str, str]:
            nearest_int = round(v)
            if abs(v - nearest_int) < 1e-9:
                s_int = str(int(nearest_int))
                return s_int, s_int
            try:
                rat = sp.nsimplify(v, rational=True, tolerance=1e-9)
                if isinstance(rat, sp.Rational) and abs(rat.q) <= 1000 and abs(float(rat) - v) < 1e-9:
                    return str(rat), sp.latex(rat)
            except Exception:
                pass
            s_num = f"{v:.8f}".rstrip("0").rstrip(".")
            if s_num == "-0":
                s_num = "0"
            return s_num, s_num

        formatted_pairs = [_format_clean_root(r["value_precise"]) for r in roots]
        exact_strs = [p[0] for p in formatted_pairs]
        latex_strs = [p[1] for p in formatted_pairs]

        return {
            "status": "VERIFIED",
            "operation": "POLYNOMIAL_ROOTS",
            "polynomial": f"{sp.expand(num)} = 0",
            "roots": [round(r["value_precise"], 8) for r in roots],
            "symbolic_roots": exact_strs,
            "excluded_poles": excluded_poles,
            "root_multiplicities": [
                {"value": round(r["value_precise"], 8), "multiplicity": r.get("multiplicity", 1)}
                for r in roots
            ],
            "residuals": [r["residual"] for r in roots],
            "exactResult": ", ".join(exact_strs) if exact_strs else "NO_REAL_SOLUTION",
            "latexResult": ",\\; ".join(f"{var_name} = {ls}" for ls in latex_strs) if latex_strs else "\\text{No solution}",
            "formattedResult": ", ".join(f"{var_name} = {es}" for es in exact_strs) if exact_strs else "No real solution",
        }
    except Exception as e:
        return {"status": "FAILED", "error": f"Root solver failed: {e}"}


def _safe_json_dumps(obj) -> str:
    def clean(v):
        if isinstance(v, float):
            return None if (math.isnan(v) or math.isinf(v)) else v
        if isinstance(v, dict):
            return {k: clean(val) for k, val in v.items()}
        if isinstance(v, list):
            return [clean(val) for val in v]
        return v
    return json.dumps(clean(obj), allow_nan=False)


if __name__ == "__main__":
    if hasattr(sys.stdin, "reconfigure"):
        try:
            sys.stdin.reconfigure(encoding="utf-8", errors="replace")
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass
    if "--daemon" in sys.argv:
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            req_id = None
            try:
                payload = json.loads(line)
                if isinstance(payload, dict):
                    req_id = payload.get("_id")
                res = solve_equation_roots(payload)
            except Exception as exc:
                res = {"status": "FAILED", "error": f"Daemon error: {exc}"}
            if req_id is not None and isinstance(res, dict):
                res["_id"] = req_id
            sys.stdout.write(_safe_json_dumps(res) + "\n")
            sys.stdout.flush()
    else:
        raw_in = sys.argv[1] if len(sys.argv) > 1 else sys.stdin.read()
        payload = json.loads(raw_in)
        print(_safe_json_dumps(solve_equation_roots(payload)))
