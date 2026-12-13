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


def _normalize_equation_str(raw: str) -> str:
    s = str(raw or "").strip()
    s = s.replace("²", "^2").replace("³", "^3").replace("⁴", "^4")
    s = s.replace("\\left(", "(").replace("\\right)", ")")
    s = s.replace("\\left[", "(").replace("\\right]", ")")
    # Insert implicit multiplication before function tokens like 2sin^2X, 4sinX, 3cos(x)
    s = re.sub(
        r'(?<![a-zA-Z_.])(\d+(?:\.\d+)?)\s*(?=\\?(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|log|ln|sqrt|abs)\b|\\?(?:sin|cos|tan|sec|csc|cot)(?:\s*\^|[a-zA-Z]|2x))',
        r'\1*',
        s
    )
    # Replace \sin^2 x, sin^2 x, \sin^{2}(x), sin^2X -> (sin(x))**2
    s = re.sub(
        r'(?<![a-zA-Z])\\?(sin|cos|tan|sec|csc|cot)\s*\^\s*\{?\s*(\d+)\s*\}?\s*(?:\(([^()]+)\)|([a-zA-Z])(?![a-zA-Z(]))',
        lambda m: f"({m.group(1)}({m.group(3) or m.group(4)}))**{m.group(2)}",
        s
    )
    # Spaceless functions: \ln5 -> log(5), \sin2x -> sin(2x), sinX -> sin(X)
    s = re.sub(r'(?<![a-zA-Z])\\?(sin|cos|tan|sec|csc|cot|log|ln)\s*(\d+(?:\.\d+)?(?:\s*[a-zA-Z])?)(?!\s*\()', r'\1(\2)', s)
    s = re.sub(r'(?<![a-zA-Z])\\?(sin|cos|tan|sec|csc|cot)(?!h(?![A-Z0-9]))([a-zA-Z])(?![a-zA-Z(])', r'\1(\2)', s)
    s = re.sub(r'\\(sin|cos|tan|sec|csc|cot|log|ln)\b', r'\1', s)
    s = re.sub(r'\bln\b', 'log', s)
    s = re.sub(r'(?<![a-zA-Z])(sin|cos|tan|sec|csc|cot|log)\s+(\d+(?:\.\d+)?(?:\s*[a-zA-Z])?|[a-zA-Z])\b(?![a-zA-Z(])', r'\1(\2)', s)
    s = re.sub(r'\\cdot|\\times', '*', s)
    s = s.replace('^', '**')
    # Preserve scientific notation like 1e-5 or 2.5E+3 while inserting implicit multiplication for 2x / 3(x)
    s = re.sub(r'(?<![a-zA-Z_.])(\d+)\s*(?![eE][+-]?\d+\b)([a-zA-Z(])', r'\1*\2', s)
    s = re.sub(r'\)\s*\(', r')*(', s)
    s = re.sub(r'\)\s*([a-zA-Z0-9])', r')*\1', s)
    return s.strip()


def _extract_raw_denominators(expr_str: str, x_sym: sp.Symbol):
    """Collects symbolic denominator factors before cancellation using evaluate=False."""
    dens = []
    try:
        raw = safe_sympify(expr_str, locals={str(x_sym): x_sym}, evaluate=False)
        for node in sp.preorder_traversal(raw):
            if isinstance(node, sp.Pow):
                exp_val = node.args[1]
                try:
                    if exp_val.is_number and float(exp_val.evalf()) < 0:
                        dens.append(node.args[0])
                except Exception:
                    pass
    except Exception:
        pass
    return dens


def _detect_trig_substitution(expr_str: str, var_sym: sp.Symbol):
    """
    Detects if an equation is a single-function trigonometric polynomial
    (e.g., sin + csc, cos + sec, tan + cot) and returns:
    (sub_fn_name, poly_in_t, t_sym, domain_bounds, exclusions, original_expr)
    """
    expr = safe_sympify(expr_str, locals={str(var_sym): var_sym})
    has_sin = expr.has(sp.sin) or expr.has(sp.csc)
    has_cos = expr.has(sp.cos) or expr.has(sp.sec)
    has_tan = expr.has(sp.tan) or expr.has(sp.cot)

    active_families = sum([1 if has_sin else 0, 1 if has_cos else 0, 1 if has_tan else 0])
    if active_families != 1 and has_sin and has_cos and not has_tan:
        # Apply Pythagorean identity sin^2(x) <-> 1 - cos^2(x) if even powers allow single-family reduction
        cand_cos = sp.expand(expr).replace(
            lambda p: isinstance(p, sp.Pow) and p.base == sp.sin(var_sym) and p.exp.is_Integer and p.exp >= 2 and p.exp % 2 == 0,
            lambda p: (1 - sp.cos(var_sym)**2)**(p.exp // 2)
        )
        if not cand_cos.has(sp.sin, sp.csc):
            expr = cand_cos
        else:
            cand_sin = sp.expand(expr).replace(
                lambda p: isinstance(p, sp.Pow) and p.base == sp.cos(var_sym) and p.exp.is_Integer and p.exp >= 2 and p.exp % 2 == 0,
                lambda p: (1 - sp.sin(var_sym)**2)**(p.exp // 2)
            )
            if not cand_sin.has(sp.cos, sp.sec):
                expr = cand_sin
        has_sin = expr.has(sp.sin) or expr.has(sp.csc)
        has_cos = expr.has(sp.cos) or expr.has(sp.sec)
        has_tan = expr.has(sp.tan) or expr.has(sp.cot)
        active_families = sum([1 if has_sin else 0, 1 if has_cos else 0, 1 if has_tan else 0])

    if active_families != 1:
        return None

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
        "original_expr": expr,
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
    var_name = payload.get("variable", "x")
    if not eq_raw or "=" not in eq_raw:
        return {"status": "FAILED", "error": "Missing equation with '='"}

    try:
        validate_payload_strings(payload)
        norm = _normalize_equation_str(eq_raw)
        # Convert |expr| absolute value bars cleanly to Abs(expr)
        while '|' in norm:
            next_norm = re.sub(r'\|\s*([^|]*?[a-zA-Z0-9_)][^|]*?)(?<![+\-*/^,(])\s*\|', r'Abs(\1)', norm, count=1)
            if next_norm == norm:
                break
            norm = next_norm
        lhs_s, rhs_s = [part.strip() for part in norm.split("=", 1)]
        complex_domain = bool(payload.get("complexDomain", False))
        x = sp.Symbol(var_name) if complex_domain else sp.Symbol(var_name, real=True)
        local_map = {var_name: x, "pi": sp.pi, "e": sp.E, "ln": sp.log, "log": sp.log, "Abs": sp.Abs, "abs": sp.Abs, "I": sp.I}
        lhs_expr = safe_sympify(lhs_s, locals=local_map)
        rhs_expr = safe_sympify(rhs_s, locals=local_map)
        diff_expr = sp.simplify(lhs_expr - rhs_expr)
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

    # Parse optional bounded real interval (e.g. "[0, 2*pi)", "(0, pi]")
    bounded_interval = None
    raw_interval = payload.get("interval")
    if raw_interval and isinstance(raw_interval, str):
        m_iv = re.match(r'^\s*([(\[])\s*([^,]+)\s*,\s*([^)\]]+)\s*([)\]])\s*$', raw_interval.strip())
        if m_iv:
            try:
                a_s = re.sub(r'(?<![a-zA-Z_.])(\d+)\s*([a-zA-Z(])', r'\1*\2', m_iv.group(2).strip().replace('^', '**'))
                b_s = re.sub(r'(?<![a-zA-Z_.])(\d+)\s*([a-zA-Z(])', r'\1*\2', m_iv.group(3).strip().replace('^', '**'))
                a_sym = safe_sympify(a_s, locals={"pi": sp.pi, "e": sp.E})
                b_sym = safe_sympify(b_s, locals={"pi": sp.pi, "e": sp.E})
                if float(sp.N(a_sym, 15)) < float(sp.N(b_sym, 15)):
                    bounded_interval = sp.Interval(a_sym, b_sym, left_open=(m_iv.group(1) == '('), right_open=(m_iv.group(4) == ')'))
            except Exception:
                bounded_interval = None

    # 1a. General SymPy Solveset for bounded-interval trig, radical, logarithmic, and absolute-value equations
    is_non_poly_or_bounded_trig = (
        (bounded_interval is not None and diff_expr.has(sp.sin, sp.cos, sp.tan, sp.csc, sp.sec, sp.cot)) or
        diff_expr.has(sp.log, sp.Abs) or
        any(isinstance(n, sp.Pow) and isinstance(n.exp, sp.Rational) and n.exp.q % 2 == 0 and n.base.has(x) for n in sp.preorder_traversal(diff_expr))
    )
    if is_non_poly_or_bounded_trig:
        try:
            dom = bounded_interval if bounded_interval is not None else sp.S.Reals
            sol_candidates = []
            ss = sp.solveset(sp.Eq(lhs_expr, rhs_expr), x, domain=dom)
            if isinstance(ss, sp.FiniteSet):
                sol_candidates = list(ss)
            elif not diff_expr.has(sp.sin, sp.cos, sp.tan, sp.csc, sp.sec, sp.cot):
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

    # 1. Try trigonometric substitution first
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

        admissible = []
        excluded = []
        for r in all_roots:
            v = r["value_precise"]
            if any(abs(v - ex) < 1e-9 for ex in exclusions):
                excluded.append({**r, "reason": "domain_exclusion"})
                continue
            if bounds is not None and (v < bounds[0] - 1e-12 or v > bounds[1] + 1e-12):
                excluded.append({**r, "reason": f"outside_range_[{bounds[0]},{bounds[1]}]"})
                continue
            admissible.append(r)

        general_solutions = []
        orig_expr = trig_info["original_expr"]
        fn_name = trig_info["fn_name"]
        for r in admissible:
            v = max(-1.0, min(1.0, r["value_precise"])) if bounds else r["value_precise"]
            if fn_name == "sin":
                a1 = math.asin(v)
                if a1 < 0:
                    a1 += 2 * math.pi
                a2 = (math.pi - a1) % (2 * math.pi)
                candidates = sorted(set([round(a1, 10), round(a2, 10)]))
                period = "2*k*pi"
            elif fn_name == "cos":
                a1 = math.acos(v)
                a2 = (2 * math.pi - a1) % (2 * math.pi)
                candidates = sorted(set([round(a1, 10), round(a2, 10)]))
                period = "2*k*pi"
            else:
                a1 = math.atan(v)
                if a1 < 0:
                    a1 += math.pi
                candidates = [round(a1, 10)]
                period = "k*pi"

            for ang in candidates:
                # Independent residual check on original trigonometric expression
                orig_res = abs(complex(orig_expr.subs(x, ang).evalf(20)))
                if orig_res < 1e-7:
                    general_solutions.append({
                        "principal_rad": float(f"{ang:.8f}"),
                        "period": period,
                        "formatted": f"{ang:.8f} + {period}",
                        "trig_residual": orig_res,
                    })

        return {
            "status": "VERIFIED",
            "operation": "TRIG_POLYNOMIAL_ROOTS",
            "substitution": f"t = {fn_name}({var_name})",
            "polynomial": f"{str(poly_expr).replace('Pythos_t', 't')} = 0",
            "exclusions": [f"t != {e:g}" for e in exclusions],
            "all_polynomial_roots": [round(r["value_precise"], 8) for r in all_roots],
            "admissible_t_roots": [round(r["value_precise"], 8) for r in admissible],
            "excluded_t_roots": [round(r["value_precise"], 8) for r in excluded],
            "general_solutions": general_solutions,
            "exactResult": ", ".join(g["formatted"] for g in general_solutions) if general_solutions else "NO_REAL_SOLUTION",
            "latexResult": ",\\; ".join(f"{var_name} = {g['formatted']}" for g in general_solutions) if general_solutions else "\\text{No solution}",
            "formattedResult": ", ".join(f"{var_name} = {g['formatted']}" for g in general_solutions) if general_solutions else "No real solution",
        }

    # 1b. General Trigonometric Solveset (mixed families like sin(x)cos(x)=sqrt(2)/4 or unbounded periodic trig)
    if diff_expr.has(sp.sin, sp.cos, sp.tan, sp.csc, sp.sec, sp.cot):
        try:
            dom_t = bounded_interval if bounded_interval is not None else sp.S.Reals
            ss_t = sp.solveset(sp.Eq(lhs_expr, rhs_expr), x, domain=dom_t)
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
            for br in branches:
                if isinstance(br, sp.ImageSet) and br.base_sets == (sp.S.Integers,) and hasattr(br.lamda, "variables") and len(br.lamda.variables) == 1:
                    n_sym = br.lamda.variables[0]
                    k_sym = sp.Symbol("k", integer=True)
                    expr_n = sp.simplify(br.lamda.expr)
                    p0 = sp.simplify(expr_n.subs(n_sym, 0))
                    p1 = sp.simplify(expr_n.subs(n_sym, 1))
                    res0 = abs(complex(sp.N(diff_expr.subs(x, p0), 20)))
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
                    for item in br:
                        res_i = abs(complex(sp.N(diff_expr.subs(x, item), 20)))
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
                    "latexResult": ",\\; ".join(latex_terms),
                    "formattedResult": ", ".join(exact_terms),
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
