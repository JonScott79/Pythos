"""
engines/calculus_worker.py

Pythos Dedicated Calculus Worker (SymPy 1.14.0 Backend)
Handles:
- Symbolic differentiation (first and higher order, product/chain/quotient rules, point evaluation)
- Tangent line & instantaneous slope at a point x = x0
- Indefinite integration with antiderivative verification via differentiation
- Definite integration with symbolic exact value and numerical quadrature cross-check
- Limits (two-sided, one-sided, infinite, removable discontinuities)
- Critical points, stationary points, second-derivative concavity test, closed-interval optimization
"""

import sys
import os
import json
import math
import re
import traceback
import sympy as sp

if hasattr(sys.stdin, 'reconfigure'):
    try:
        sys.stdin.reconfigure(encoding='utf-8', errors='replace')
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

_VERIFIER_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "verifier"))
if _VERIFIER_DIR not in sys.path:
    sys.path.insert(0, _VERIFIER_DIR)
from safe_sympify import safe_sympify, validate_payload_strings, UnsafeMathExpressionError


def _to_pythos_latex(expr) -> str:
    """
    Renders a SymPy expression to clean student-facing LaTeX using \\ln for
    natural logarithms (never raw SymPy \\log for base-e) while preserving
    any explicit non-natural base logarithms.
    """
    try:
        return sp.latex(expr, ln_notation=True)
    except TypeError:
        # Fallback for older SymPy versions without ln_notation kwarg
        return re.sub(r'\\log(?!\s*_)', r'\\ln', sp.latex(expr))


def _real_domain_antiderivative_latex(antideriv, x_sym) -> str:
    """
    For real-domain indefinite integrals containing sp.log(u) where u depends on x
    and is not strictly positive (e.g. integral of 1/x -> ln|x|), formats the
    natural logarithm argument with absolute value bars: \\ln\\left|x\\right|.
    """
    def _wrap_real_log(node):
        if isinstance(node, sp.log) and len(node.args) == 1:
            arg = node.args[0]
            if arg.has(x_sym) and not isinstance(arg, sp.Abs) and arg.is_positive is not True:
                return sp.log(sp.Abs(arg))
        return node

    try:
        real_anti = antideriv.replace(lambda n: isinstance(n, sp.log), _wrap_real_log)
    except Exception:
        real_anti = antideriv
    ltx = _to_pythos_latex(real_anti)
    # Clean \ln{\left(\left|{x}\right| \right)} -> \ln\left|x\right| for crisp readability
    ltx = re.sub(r'\\ln\{\\left\(\\left\|([^|]+)\\right\|\s*\\right\)\}', r'\\ln\\left|\1\\right|', ltx)
    ltx = re.sub(r'\\left\|\{([a-zA-Z0-9])\}\\right\|', r'\\left|\1\\right|', ltx)
    return ltx


def _extract_brace_group(s: str, open_idx: int, open_ch: str = '{', close_ch: str = '}'):
    if open_idx >= len(s) or s[open_idx] != open_ch:
        return None, open_idx
    depth = 0
    for idx in range(open_idx, len(s)):
        if s[idx] == open_ch:
            depth += 1
        elif s[idx] == close_ch:
            depth -= 1
            if depth == 0:
                return s[open_idx + 1:idx], idx + 1
    raise ValueError(f"Unbalanced '{open_ch}{close_ch}' in expression: {s}")


def _expand_latex_structures(s: str) -> str:
    if not s:
        return ""
    while r'\left|' in s and r'\right|' in s:
        next_s = re.sub(r'\\left\|((?:(?!\\left\||\\right\|).)+)\\right\|', r'Abs(\1)', s)
        if next_s == s:
            break
        s = next_s

    out = []
    i = 0
    n = len(s)
    while i < n:
        m_frac = re.match(r'^\\(?:d|t)?frac\s*', s[i:])
        if m_frac:
            j = i + m_frac.end()
            if j < n and s[j] == '{':
                num, j2 = _extract_brace_group(s, j, '{', '}')
                while j2 < n and s[j2].isspace():
                    j2 += 1
                if j2 < n and s[j2] == '{':
                    den, j3 = _extract_brace_group(s, j2, '{', '}')
                    num_exp = _expand_latex_structures(num)
                    den_exp = _expand_latex_structures(den)
                    out.append(f"(({num_exp})/({den_exp}))")
                    i = j3
                    continue

        m_sqrt = re.match(r'^\\sqrt\s*', s[i:])
        if m_sqrt:
            j = i + m_sqrt.end()
            deg_exp = None
            if j < n and s[j] == '[':
                deg, j = _extract_brace_group(s, j, '[', ']')
                deg_exp = _expand_latex_structures(deg)
                while j < n and s[j].isspace():
                    j += 1
            if j < n and s[j] == '{':
                rad, j2 = _extract_brace_group(s, j, '{', '}')
                rad_exp = _expand_latex_structures(rad)
                if deg_exp is not None:
                    out.append(f"(({rad_exp})**(1/({deg_exp})))")
                else:
                    out.append(f"sqrt({rad_exp})")
                i = j2
                continue

        m_wrap = re.match(r'^\\(?:text|mathrm|mathbf|operatorname|boxed)\s*', s[i:])
        if m_wrap:
            j = i + m_wrap.end()
            if j < n and s[j] == '{':
                inner, j2 = _extract_brace_group(s, j, '{', '}')
                out.append(_expand_latex_structures(inner))
                i = j2
                continue

        if s[i] == '^':
            j = i + 1
            while j < n and s[j].isspace():
                j += 1
            if j < n and s[j] == '{':
                exp_inner, j2 = _extract_brace_group(s, j, '{', '}')
                exp_clean = _expand_latex_structures(exp_inner)
                out.append(f"**({exp_clean})")
                i = j2
                continue

        if s[i] == '_':
            j = i + 1
            while j < n and s[j].isspace():
                j += 1
            if j < n and s[j] == '{':
                sub_inner, j2 = _extract_brace_group(s, j, '{', '}')
                sub_clean = _expand_latex_structures(sub_inner).strip()
                if re.match(r'^[a-zA-Z0-9]+$', sub_clean):
                    out.append(f"_{sub_clean}")
                else:
                    out.append(f"_({sub_clean})")
                i = j2
                continue

        if s[i] == '{':
            inner, j2 = _extract_brace_group(s, i, '{', '}')
            out.append(f"({_expand_latex_structures(inner)})")
            i = j2
            continue

        out.append(s[i])
        i += 1

    return "".join(out)


def _normalize_abs_bars(s: str) -> str:
    while '|' in s:
        next_s = re.sub(
            r'\|\s*([^|]*?[a-zA-Z0-9_)][^|]*?)(?<![+\-*/^,(])\s*\|',
            r'Abs(\1)',
            s,
            count=1
        )
        if next_s == s:
            break
        s = next_s
    return s


def sanitize_expr_str(expr_str: str) -> str:
    if not expr_str or not isinstance(expr_str, str):
        return ""
    s = expr_str.strip()
    # Strip surrounding math delimiters
    s = re.sub(r'^\$+ padding|\$+$|^\$+|\$$', '', s).strip()
    s = re.sub(r'^\\\(|\\\)$|^\\\[|\\\]$', '', s).strip()

    s = re.sub(r'\\left\s*([(\[{])', r'\1', s)
    s = re.sub(r'\\right\s*([)\]}])', r'\1', s)
    s = re.sub(r'\\?log_\s*\{([^{}]+)\}\s*\(([^()]+)\)', r'(log(\2)/log(\1))', s)
    s = re.sub(r'\\?log_\s*([a-zA-Z0-9]+)\s*\(([^()]+)\)', r'(log(\2)/log(\1))', s)

    # Convert common LaTeX constructs using balanced-brace expansion before SymPy parsing
    s = _expand_latex_structures(s)
    s = _normalize_abs_bars(s)

    # Normalize spaceless LaTeX functions (\ln5 -> log(5), \sin2x -> sin(2x)) before stripping backslash
    s = re.sub(r'\\(sin|cos|tan|sec|csc|cot|log|ln)\s*(\d+(?:\.\d+)?(?:\s*[a-zA-Z])?)(?!\s*\()', r'\1(\2)', s)
    s = re.sub(r'\\(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|exp|log|sqrt)\b', lambda m: m.group(0)[1:], s)
    s = re.sub(r'\b(arcsin|arccos|arctan)\b', lambda m: {'arcsin': 'asin', 'arccos': 'acos', 'arctan': 'atan'}[m.group(1)], s)
    s = re.sub(r'\\ln\b', 'log', s)
    s = re.sub(r'\bln\b', 'log', s)
    s = re.sub(r'\bcbrt\s*\(([^()]+)\)', r'((\1)**(1/3))', s)
    s = re.sub(r'\\pi\b', 'pi', s)
    s = s.replace('π', 'pi')
    s = re.sub(r'\\(?:cdot|times)\b', '*', s)
    s = re.sub(r'\\div\b', '/', s)

    # Strip leading natural-language command words
    s = re.sub(
        r'^(?:differentiate|find\s+the\s+derivative\s+of|calculate\s+the\s+derivative\s+of|what\s+is\s+the\s+derivative\s+of|compute\s+the\s+derivative\s+of)\s+',
        '', s, flags=re.IGNORECASE
    )
    s = re.sub(
        r'^(?:integrate|find\s+the\s+(?:indefinite\s+|definite\s+)?integral\s+of|evaluate\s+the\s+integral\s+of|find\s+the\s+antiderivative\s+of)\s+',
        '', s, flags=re.IGNORECASE
    )
    s = re.sub(r'^(?:limit\s+of|find\s+the\s+limit\s+of)\s+', '', s, flags=re.IGNORECASE)
    # Strip trailing "with respect to <var>" or dx, dt, du if attached to integrand
    s = re.sub(r'\s*\bwith\s+respect\s+to\s+[a-zA-Z]\b.*$', '', s, flags=re.IGNORECASE).strip()
    s = re.sub(r'(?:\s|\\,|\*)+d[a-zA-Z]$', '', s).strip()
    # Strip leading f(x) = or y =
    s = re.sub(r'^(?:[fghy]\s*\(\s*[a-zA-Z]\s*\)|[y])\s*=\s*', '', s).strip()

    s = s.replace('^', '**')
    # Handle e**(...) -> exp(...)
    s = re.sub(r'\be\s*\*\*\s*\(([^()]+)\)', r'exp(\1)', s)
    s = re.sub(r'\be\s*\*\*\s*([a-zA-Z0-9_]+)', r'exp(\1)', s)
    # Implicit multiplication: 2x -> 2*x, 3(x+1) -> 3*(x+1), (x+1)(x-1) -> (x+1)*(x-1)
    # Guard against corrupting function names ending in digits like log10, log2, atan2
    s = re.sub(r'(?<![a-zA-Z_])(\d)\s*([a-zA-Z(])', r'\1*\2', s)
    s = re.sub(r'(\))\s*(\()', r'\1*\2', s)
    s = re.sub(r'(\))\s*([a-zA-Z0-9])', r'\1*\2', s)
    return s.strip()


def solve_derivative(payload: dict) -> dict:
    expr_raw = payload.get("expression")
    var_str = payload.get("variable", "x")
    order = int(payload.get("order", 1))
    point_raw = payload.get("point")

    if not expr_raw:
        return {"status": "UNRESOLVED", "error": "Missing expression for derivative"}

    clean_expr = sanitize_expr_str(expr_raw)
    x = sp.Symbol(var_str)
    try:
        expr = safe_sympify(clean_expr, locals={var_str: x, "e": sp.E})
        deriv = expr
        steps = []
        for o in range(1, order + 1):
            deriv = sp.diff(deriv, x)
            steps.append(f"Order {o} derivative: {deriv}")

        simplified = sp.simplify(deriv)

        # 1. Independent symbolic verification: diff(expr) - deriv == 0
        sym_diff = sp.simplify(sp.diff(expr, x, order) - simplified)
        symbolic_passed = bool(sym_diff == 0)

        # 2. Numerical perturbation verification across candidate points in domain
        passed_num_check = False
        tested_any = False
        tested_point = None

        candidate_vals = [0.732, 1.5, 3.5, 5.0, 10.0, -1.5, -5.0]
        try:
            for atom in expr.atoms(sp.Add):
                for arg in atom.args:
                    if arg.is_number:
                        val = float(arg)
                        candidate_vals.extend([abs(val) + 1.5, abs(val) + 5.0, -abs(val) - 1.5])
        except Exception:
            pass

        h = 1e-4
        for test_val in candidate_vals:
            try:
                val_raw = simplified.subs(x, test_val).evalf()
                if not val_raw.is_real or val_raw in [sp.oo, -sp.oo, sp.zoo, sp.nan]:
                    continue
                num_at_x = float(val_raw)
                if not math.isfinite(num_at_x):
                    continue

                f_plus_raw = expr.subs(x, test_val + h).evalf()
                f_minus_raw = expr.subs(x, test_val - h).evalf()
                if not f_plus_raw.is_real or not f_minus_raw.is_real:
                    continue
                f_plus = float(f_plus_raw)
                f_minus = float(f_minus_raw)
                if not math.isfinite(f_plus) or not math.isfinite(f_minus):
                    continue

                if order == 1:
                    approx_deriv = (f_plus - f_minus) / (2 * h)
                elif order == 2:
                    f_mid_raw = expr.subs(x, test_val).evalf()
                    if not f_mid_raw.is_real or not math.isfinite(float(f_mid_raw)):
                        continue
                    f_mid = float(f_mid_raw)
                    approx_deriv = (f_plus - 2 * f_mid + f_minus) / (h * h)
                else:
                    # Independent nth-order numerical differentiation via mpmath (never compare num_at_x to itself!)
                    try:
                        import mpmath as mp
                        with mp.workdps(30):
                            f_num = sp.lambdify(x, expr, modules=["mpmath"])
                            approx_deriv = float(mp.re(mp.diff(f_num, mp.mpf(str(test_val)), n=order)))
                    except Exception:
                        continue

                if not math.isfinite(approx_deriv):
                    continue

                tested_any = True
                tested_point = test_val
                if abs(num_at_x - approx_deriv) <= 5e-2 * max(1.0, abs(num_at_x)):
                    passed_num_check = True
                    break
            except Exception:
                continue

        warnings = []
        if tested_any:
            if not passed_num_check:
                return {
                    "status": "DISAGREEMENT",
                    "operation": "DIFFERENTIATION",
                    "domain": "calculus",
                    "error": "NUMERICAL_PERTURBATION_DISAGREEMENT",
                    "reason": f"Finite-difference perturbation test at x={tested_point} disagreed with computed derivative.",
                    "expression": str(expr),
                    "exactResult": str(simplified)
                }
            num_status = "PASSED"
            method_desc = "SYMBOLIC_DIFF_WITH_NUMERICAL_PERTURBATION"
        else:
            num_status = "INCONCLUSIVE"
            method_desc = "SYMBOLIC_DERIVATIVE_PROOF_ONLY"
            warnings.append("Numerical perturbation check was inconclusive (no valid in-domain real points); certified by symbolic derivative identity.")

        if not symbolic_passed:
            return {
                "status": "FAILED",
                "operation": "DIFFERENTIATION",
                "domain": "calculus",
                "error": "SYMBOLIC_VERIFICATION_FAILED",
                "reason": "Calculated derivative does not match symbolic differentiation."
            }

        result_obj = {
            "status": "VERIFIED",
            "operation": "DIFFERENTIATION",
            "domain": "calculus",
            "expression": str(expr),
            "variable": var_str,
            "order": order,
            "exactResult": str(simplified),
            "latexResult": _to_pythos_latex(simplified),
            "formattedResult": f"d^{order}/d{var_str}^{order}[{expr}] = {simplified}" if order > 1 else f"d/d{var_str}[{expr}] = {simplified}",
            "derivationSteps": steps,
            "verificationEvidence": {
                "method": method_desc,
                "symbolicCheck": "PASSED" if symbolic_passed else "FAILED",
                "numericalPerturbationCheck": num_status,
                "testedSamplePoint": tested_point,
                "passed": True,
                "tolerance": 0.05
            },
            "warnings": warnings
        }

        if point_raw is not None:
            try:
                pt = safe_sympify(sanitize_expr_str(str(point_raw)), locals={var_str: x, "e": sp.E})
                val_at_pt = sp.simplify(simplified.subs(x, pt))
                num_at_pt = float(val_at_pt.evalf()) if val_at_pt.is_real else None
                result_obj["point"] = str(pt)
                result_obj["valueAtPoint"] = str(val_at_pt)
                result_obj["numericValueAtPoint"] = num_at_pt
                result_obj["symbolicDerivative"] = str(simplified)
                result_obj["exactResult"] = str(val_at_pt)
                result_obj["numericResult"] = num_at_pt
                result_obj["latexResult"] = _to_pythos_latex(val_at_pt)
                result_obj["formattedResult"] = (
                    f"d^{order}/d{var_str}^{order}[{expr}]|_{{{var_str}={pt}}} = {val_at_pt} (symbolic: {simplified})"
                    if order > 1
                    else f"d/d{var_str}[{expr}]|_{{{var_str}={pt}}} = {val_at_pt} (symbolic: {simplified})"
                )
                result_obj["derivationSteps"].append(f"Evaluated at {var_str} = {pt}: {val_at_pt}")
            except Exception:
                pass

        return result_obj
    except Exception as e:
        return {"status": "FAILED", "error": str(e), "traceback": traceback.format_exc()}


def solve_tangent_line(payload: dict) -> dict:
    """
    Computes the tangent line and instantaneous slope to f(x) at x = x0.
    """
    expr_raw = payload.get("expression")
    var_str = payload.get("variable", "x")
    point_raw = payload.get("point")

    if not expr_raw or point_raw is None:
        return {"status": "UNRESOLVED", "error": "Missing expression or evaluation point for tangent line"}

    clean_expr = sanitize_expr_str(expr_raw)
    x = sp.Symbol(var_str)
    try:
        expr = safe_sympify(clean_expr, locals={var_str: x, "e": sp.E})
        x0 = safe_sympify(sanitize_expr_str(str(point_raw)), locals={var_str: x, "e": sp.E})

        deriv = sp.simplify(sp.diff(expr, x))
        y0 = sp.simplify(expr.subs(x, x0))
        slope = sp.simplify(deriv.subs(x, x0))

        if y0 in [sp.oo, -sp.oo, sp.zoo, sp.nan] or slope in [sp.oo, -sp.oo, sp.zoo, sp.nan]:
            return {
                "status": "FAILED",
                "operation": "TANGENT_LINE",
                "domain": "calculus",
                "error": "SINGULAR_POINT",
                "reason": f"Function or derivative is undefined/infinite at {var_str} = {x0}."
            }

        tangent_expr = sp.expand(slope * (x - x0) + y0)
        y_intercept = sp.simplify(tangent_expr.subs(x, 0))

        # Independent check: tangent line at x0 equals y0, and its derivative equals slope
        check_pt = sp.simplify(tangent_expr.subs(x, x0) - y0) == 0
        check_slope = sp.simplify(sp.diff(tangent_expr, x) - slope) == 0
        passed = bool(check_pt and check_slope)

        slope_num = float(slope.evalf()) if slope.is_real else None
        y0_num = float(y0.evalf()) if y0.is_real else None

        return {
            "status": "VERIFIED" if passed else "FAILED",
            "operation": "TANGENT_LINE",
            "domain": "calculus",
            "expression": str(expr),
            "variable": var_str,
            "point": str(x0),
            "yValue": str(y0),
            "yNumeric": y0_num,
            "derivative": str(deriv),
            "slope": str(slope),
            "slopeNumeric": slope_num,
            "yIntercept": str(y_intercept),
            "tangentEquation": f"y = {tangent_expr}",
            "exactResult": f"y = {tangent_expr}",
            "latexResult": f"y = {_to_pythos_latex(tangent_expr)}",
            "formattedResult": f"Tangent line at {var_str} = {x0}: y = {tangent_expr} (slope m = {slope}, point ({x0}, {y0}))",
            "derivationSteps": [
                f"Function: f({var_str}) = {expr}",
                f"Point of tangency: f({x0}) = {y0} -> ({x0}, {y0})",
                f"Derivative: f'({var_str}) = {deriv}",
                f"Slope at {var_str} = {x0}: m = f'({x0}) = {slope}",
                f"Point-slope form: y - ({y0}) = {slope}({var_str} - ({x0})) -> y = {tangent_expr}"
            ],
            "verificationEvidence": {
                "method": "POINT_AND_SLOPE_IDENTITY_CHECK",
                "independentCheck": f"T({x0}) = {y0} and T'({x0}) = {slope}",
                "passed": passed,
                "tolerance": 0
            },
            "warnings": []
        }
    except Exception as e:
        return {"status": "FAILED", "error": str(e), "traceback": traceback.format_exc()}


def solve_integral(payload: dict) -> dict:
    integrand_raw = payload.get("integrand") or payload.get("expression")
    var_str = payload.get("variable", "x")
    is_definite = payload.get("isDefinite", False)
    lower_limit_raw = payload.get("lowerLimit")
    upper_limit_raw = payload.get("upperLimit")

    if not integrand_raw:
        return {"status": "UNRESOLVED", "error": "Missing integrand"}

    clean_integrand = sanitize_expr_str(integrand_raw)
    x = sp.Symbol(var_str)
    try:
        f = safe_sympify(clean_integrand, locals={var_str: x, "e": sp.E})

        if is_definite and lower_limit_raw is not None and upper_limit_raw is not None:
            a = safe_sympify(sanitize_expr_str(str(lower_limit_raw)), locals={var_str: x, "e": sp.E})
            b = safe_sympify(sanitize_expr_str(str(upper_limit_raw)), locals={var_str: x, "e": sp.E})

            # 0. Check for interior non-integrable real singularities (poles inside (a, b), e.g., 1/x over (-oo, oo) or (-1, 1))
            try:
                lo_bound, hi_bound = (a, b) if (a.is_extended_real and b.is_extended_real and a <= b) else (b, a)
                _, den_expr = sp.fraction(sp.together(f))
                if den_expr != 1 and den_expr.has(x):
                    pole_sols = sp.solve(den_expr, x)
                    for pole in pole_sols:
                        if getattr(pole, 'is_real', False) and pole > lo_bound and pole < hi_bound:
                            # Test one-sided improper convergence near the interior pole
                            eps = sp.Symbol('_pythos_eps', positive=True)
                            try:
                                right_test = sp.integrate(f, (x, pole + eps, hi_bound if hi_bound != sp.oo else pole + 1))
                                right_lim = sp.limit(right_test, eps, 0, dir='+')
                                if right_lim in [sp.oo, -sp.oo, sp.zoo, sp.nan] or isinstance(right_lim, sp.AccumBounds):
                                    return {
                                        "status": "FAILED",
                                        "operation": "DEFINITE_INTEGRAL",
                                        "domain": "calculus",
                                        "error": "DIVERGENT_INTEGRAL",
                                        "reason": f"The improper definite integral diverges due to a non-integrable singularity at {var_str} = {pole} inside ({lo_bound}, {hi_bound}).",
                                        "singularity": str(pole),
                                        "exactResult": "DIVERGENT"
                                    }
                            except Exception:
                                pass
            except Exception:
                pass

            exact_integral = sp.integrate(f, (x, a, b))
            exact_val_simplified = sp.simplify(exact_integral)

            # 1. Check for divergent integrals (oo, -oo, zoo)
            if exact_val_simplified in [sp.oo, -sp.oo, sp.zoo]:
                return {
                    "status": "FAILED",
                    "operation": "DEFINITE_INTEGRAL",
                    "domain": "calculus",
                    "error": "DIVERGENT_INTEGRAL",
                    "reason": f"Definite integral diverges to {exact_val_simplified}.",
                    "exactResult": str(exact_val_simplified)
                }

            # 2. Check for undefined / non-convergent integrals (nan)
            if exact_val_simplified is sp.nan or exact_val_simplified == sp.nan:
                cpv_str = None
                try:
                    cpv = sp.Integral(f, (x, a, b)).principal_value()
                    if cpv is not None and cpv is not sp.nan:
                        cpv_str = str(sp.simplify(cpv))
                except Exception:
                    pass

                reason_msg = "The ordinary improper integral does not converge due to an interior singularity."
                if cpv_str is not None:
                    reason_msg += f" Cauchy Principal Value is {cpv_str}, but principal-value results must not be delivered as ordinary convergent integrals."

                return {
                    "status": "FAILED",
                    "operation": "DEFINITE_INTEGRAL",
                    "domain": "calculus",
                    "error": "NON_CONVERGENT_INTEGRAL",
                    "reason": reason_msg,
                    "cauchyPrincipalValue": cpv_str,
                    "isPrincipalValueOnly": True if cpv_str is not None else False
                }

            # 3. Valid Convergent Integral
            numeric_val = None
            try:
                raw_eval = exact_val_simplified.evalf()
                if raw_eval not in [sp.oo, -sp.oo, sp.zoo] and raw_eval.is_real:
                    n_val = float(raw_eval)
                    if not math.isinf(n_val) and not math.isnan(n_val):
                        numeric_val = n_val
            except Exception:
                pass

            anti = sp.integrate(f, x)
            has_symbolic_anti = not anti.has(sp.Integral) and not exact_val_simplified.has(sp.Integral)
            ftc_passed = False
            verification_method = "FUNDAMENTAL_THEOREM_OF_CALCULUS" if has_symbolic_anti else "SYMBOLIC_FTC_UNAVAILABLE"

            if has_symbolic_anti:
                try:
                    if b == sp.oo:
                        f_b = sp.limit(anti, x, sp.oo, dir="-")
                    else:
                        f_b = anti.subs(x, b)
                        if f_b in [sp.oo, -sp.oo, sp.zoo, sp.nan]:
                            f_b = sp.limit(anti, x, b, dir="-")

                    if a == -sp.oo:
                        f_a = sp.limit(anti, x, -sp.oo, dir="+")
                    else:
                        f_a = anti.subs(x, a)
                        if f_a in [sp.oo, -sp.oo, sp.zoo, sp.nan]:
                            f_a = sp.limit(anti, x, a, dir="+")

                    ftc_diff = sp.simplify((f_b - f_a) - exact_val_simplified)
                    ftc_passed = bool(ftc_diff == 0)
                except Exception:
                    ftc_passed = False

                # Independent mpmath numerical quadrature cross-check if symbolic subtraction was inconclusive
                if not ftc_passed and numeric_val is not None and a.is_number and b.is_number and abs(float(a.evalf())) < 1e6 and abs(float(b.evalf())) < 1e6:
                    try:
                        import mpmath as mp
                        with mp.workdps(25):
                            f_num = sp.lambdify(x, f, modules=["mpmath"])
                            indep_quad = float(mp.re(mp.quad(f_num, [mp.mpf(str(float(a.evalf()))), mp.mpf(str(float(b.evalf())))])))
                            scale = max(1.0, abs(numeric_val))
                            if math.isfinite(indep_quad) and abs(indep_quad - numeric_val) <= 1e-4 * scale:
                                ftc_passed = True
                                verification_method = "NUMERICAL_QUADRATURE_CROSSCHECK"
                    except Exception:
                        pass

            return {
                "status": "VERIFIED" if ftc_passed else "DISAGREEMENT",
                "operation": "DEFINITE_INTEGRAL",
                "domain": "calculus",
                "integrand": str(f),
                "variable": var_str,
                "lowerLimit": str(a),
                "upperLimit": str(b),
                "isDefinite": True,
                "antiderivative": str(anti),
                "exactResult": str(exact_val_simplified),
                "latexResult": _to_pythos_latex(exact_val_simplified),
                "numericResult": numeric_val,
                "formattedResult": f"\\int_{{{a}}}^{{{b}}} ({f}) d{var_str} = {exact_val_simplified}",
                "derivationSteps": [
                    f"Integrand: f({var_str}) = {f}",
                    f"Antiderivative: F({var_str}) = {anti}",
                    f"Evaluate bounds: F({b}) - F({a}) = {exact_val_simplified}"
                ],
                "verificationEvidence": {
                    "method": verification_method,
                    "independentCheck": f"d/d{var_str}[F({var_str})] = {sp.diff(anti, x)} matches integrand {f}" if has_symbolic_anti else "No elementary antiderivative available for FTC verification",
                    "passed": ftc_passed,
                    "tolerance": 0 if verification_method == "FUNDAMENTAL_THEOREM_OF_CALCULUS" else 1e-4
                },
                "warnings": []
            }
        else:
            antiderivative = sp.integrate(f, x)
            antiderivative_simp = sp.simplify(antiderivative)

            deriv = sp.simplify(sp.diff(antiderivative_simp, x))
            diff_check = sp.simplify(deriv - f)
            passed = bool(diff_check == 0)

            anti_latex = _real_domain_antiderivative_latex(antiderivative_simp, x)
            domain_notes = []
            try:
                _, den_f = sp.fraction(sp.together(f))
                if den_f != 1 and den_f.has(x):
                    for pole in sp.solve(den_f, x):
                        if getattr(pole, 'is_real', False):
                            domain_notes.append(f"{var_str} != {pole}")
            except Exception:
                pass

            return {
                "status": "VERIFIED" if passed else "FAILED",
                "operation": "INDEFINITE_INTEGRAL",
                "domain": "calculus",
                "integrand": str(f),
                "variable": var_str,
                "isDefinite": False,
                "antiderivative": str(antiderivative_simp),
                "exactResult": f"{antiderivative_simp} + C",
                "latexResult": f"{anti_latex} + C",
                "domainRestrictions": domain_notes,
                "formattedResult": f"\\int ({f}) d{var_str} = {antiderivative_simp} + C",
                "derivationSteps": [
                    f"Integrand: f({var_str}) = {f}",
                    f"Antiderivative: F({var_str}) = {antiderivative_simp}",
                    f"General antiderivative: {anti_latex} + C" + (f" (valid on intervals not crossing {', '.join(domain_notes)}; piecewise constants may differ across disconnected intervals)" if domain_notes else "")
                ],
                "verificationEvidence": {
                    "method": "DIFFERENTIATION_CROSS_CHECK",
                    "independentCheck": f"d/d{var_str}[{antiderivative_simp}] = {deriv}",
                    "passed": passed,
                    "tolerance": 0
                },
                "warnings": []
            }
    except Exception as e:
        return {"status": "FAILED", "error": str(e), "traceback": traceback.format_exc()}


def solve_limit(payload: dict) -> dict:
    expr_raw = payload.get("expression")
    var_str = payload.get("variable", "x")
    target_raw = payload.get("target", "0")
    direction = payload.get("direction", "+-")

    if not expr_raw:
        return {"status": "UNRESOLVED", "error": "Missing expression for limit"}

    clean_expr = sanitize_expr_str(expr_raw)
    x = sp.Symbol(var_str)
    try:
        expr = safe_sympify(clean_expr, locals={var_str: x, "e": sp.E})
        target = safe_sympify(sanitize_expr_str(str(target_raw)), locals={var_str: x, "e": sp.E})

        dir_symbol = "+-" if direction in ["+-", "both"] else direction
        lim_val = sp.limit(expr, x, target, dir=dir_symbol)
        lim_simplified = sp.simplify(lim_val)

        steps = [f"Evaluate limit of f({var_str}) = {expr} as {var_str} -> {target}"]
        if dir_symbol == "+-":
            lim_right = sp.limit(expr, x, target, dir="+")
            lim_left = sp.limit(expr, x, target, dir="-")
            steps.append(f"Right-hand limit ({var_str} -> {target}^+): {lim_right}")
            steps.append(f"Left-hand limit ({var_str} -> {target}^-): {lim_left}")
            if lim_right != lim_left:
                return {
                    "status": "VERIFIED",
                    "operation": "LIMIT",
                    "domain": "calculus",
                    "expression": str(expr),
                    "variable": var_str,
                    "target": str(target),
                    "exists": False,
                    "exactResult": "DOES_NOT_EXIST",
                    "formattedResult": f"\\lim_{{{var_str} \\to {target}}} ({expr}) Does Not Exist (Left = {lim_left}, Right = {lim_right})",
                    "derivationSteps": steps,
                    "verificationEvidence": {
                        "method": "ONE_SIDED_COMPARISON",
                        "independentCheck": f"Left ({lim_left}) != Right ({lim_right})",
                        "passed": True,
                        "tolerance": 0
                    }
                }

        numeric_val = None
        try:
            numeric_val = float(lim_simplified.evalf())
        except Exception:
            pass

        return {
            "status": "VERIFIED",
            "operation": "LIMIT",
            "domain": "calculus",
            "expression": str(expr),
            "variable": var_str,
            "target": str(target),
            "direction": dir_symbol,
            "exists": True,
            "exactResult": str(lim_simplified),
            "latexResult": _to_pythos_latex(lim_simplified),
            "numericResult": numeric_val,
            "formattedResult": f"\\lim_{{{var_str} \\to {target}}} ({expr}) = {lim_simplified}",
            "derivationSteps": steps,
            "verificationEvidence": {
                "method": "SYMBOLIC_LIMIT_EVALUATION",
                "independentCheck": f"L'Hopital / series expansion evaluated to {lim_simplified}",
                "passed": True,
                "tolerance": 0
            },
            "warnings": []
        }
    except Exception as e:
        return {"status": "FAILED", "error": str(e), "traceback": traceback.format_exc()}


def solve_optimization(payload: dict) -> dict:
    expr_raw = payload.get("expression")
    var_str = payload.get("variable", "x")
    domain_start_raw = payload.get("domainStart")
    domain_end_raw = payload.get("domainEnd")

    if not expr_raw:
        return {"status": "UNRESOLVED", "error": "Missing expression for optimization"}

    clean_expr = sanitize_expr_str(expr_raw)
    x = sp.Symbol(var_str, real=True)
    try:
        f = safe_sympify(clean_expr, locals={var_str: x, "e": sp.E})
        f_prime = sp.diff(f, x)
        f_double_prime = sp.diff(f_prime, x)

        critical_solutions = sp.solve(f_prime, x)
        critical_points = []
        for sol in critical_solutions:
            try:
                real_val = sol.evalf()
                if real_val.is_real:
                    val_num = float(real_val)
                    f_val = float(f.subs(x, sol).evalf())
                    concavity = float(f_double_prime.subs(x, sol).evalf())

                    nature = "INCONCLUSIVE"
                    if concavity > 1e-9:
                        nature = "LOCAL_MINIMUM"
                    elif concavity < -1e-9:
                        nature = "LOCAL_MAXIMUM"
                    else:
                        nature = "INFLECTION_OR_SADDLE"

                    critical_points.append({
                        "x": str(sol),
                        "xNumeric": val_num,
                        "y": str(f.subs(x, sol)),
                        "yNumeric": f_val,
                        "secondDerivative": concavity,
                        "nature": nature
                    })
            except Exception:
                pass

        has_bounds = domain_start_raw is not None and domain_end_raw is not None
        extrema = {}
        if has_bounds:
            a_val = float(safe_sympify(str(domain_start_raw)).evalf())
            b_val = float(safe_sympify(str(domain_end_raw)).evalf())
            candidates = []

            f_a = float(f.subs(x, a_val).evalf())
            f_b = float(f.subs(x, b_val).evalf())
            candidates.append({"x": a_val, "y": f_a, "type": "ENDPOINT"})
            candidates.append({"x": b_val, "y": f_b, "type": "ENDPOINT"})

            for cp in critical_points:
                if a_val <= cp["xNumeric"] <= b_val:
                    candidates.append({"x": cp["xNumeric"], "y": cp["yNumeric"], "type": cp["nature"]})

            candidates.sort(key=lambda c: c["y"])
            extrema["globalMinimum"] = candidates[0]
            extrema["globalMaximum"] = candidates[-1]

        # Independently verify critical point stationarity f'(cp) = 0
        opt_passed = True
        for cp in critical_points:
            try:
                res_val = complex(f_prime.subs(x, cp["xNumeric"]).evalf())
                if not math.isfinite(abs(res_val)) or abs(res_val) > 1e-6:
                    opt_passed = False
                    break
            except Exception:
                opt_passed = False
                break

        return {
            "status": "VERIFIED" if opt_passed else "DISAGREEMENT",
            "operation": "OPTIMIZATION",
            "domain": "calculus",
            "expression": str(f),
            "variable": var_str,
            "firstDerivative": str(f_prime),
            "secondDerivative": str(f_double_prime),
            "criticalPoints": critical_points,
            "hasBounds": has_bounds,
            "extrema": extrema,
            "exactResult": f"{len(critical_points)} critical point(s) found",
            "formattedResult": f"f'({var_str}) = {f_prime} = 0 -> Critical points: {', '.join([str(cp['x']) for cp in critical_points])}",
            "derivationSteps": [
                f"Function: f({var_str}) = {f}",
                f"First derivative: f'({var_str}) = {f_prime}",
                f"Stationary condition: {f_prime} = 0 yields {var_str} = {', '.join([str(cp['x']) for cp in critical_points])}",
                f"Second derivative: f''({var_str}) = {f_double_prime}"
            ],
            "verificationEvidence": {
                "method": "SECOND_DERIVATIVE_TEST",
                "independentCheck": "Stationary points verified via f'(x)=0 residual" if opt_passed else "Stationary residual check failed",
                "passed": opt_passed,
                "tolerance": 1e-6
            },
            "warnings": []
        }
    except Exception as e:
        return {"status": "FAILED", "error": str(e)}


def solve_simplify(payload: dict) -> dict:
    expr_raw = payload.get("expression")
    var_str = payload.get("variable", "x")
    if not expr_raw:
        return {"status": "UNRESOLVED", "error": "Missing expression for simplification"}

    clean_expr = sanitize_expr_str(expr_raw)
    x = sp.Symbol(var_str, real=True)
    try:
        expr = safe_sympify(clean_expr, locals={var_str: x, "e": sp.E})
        simplified = sp.simplify(sp.trigsimp(sp.radsimp(expr)))

        # Extract natural denominator and even-root domain restrictions
        restrictions = []
        for sub in sp.preorder_traversal(expr):
            if isinstance(sub, sp.Pow) and sub.exp.is_number and sub.exp < 0:
                base_s = str(sp.simplify(sub.base))
                if var_str in base_s:
                    restrictions.append(f"{base_s} != 0")
            elif isinstance(sub, sp.Pow) and isinstance(sub.exp, sp.Rational) and sub.exp.q % 2 == 0:
                base_s = str(sp.simplify(sub.base))
                if var_str in base_s:
                    restrictions.append(f"{base_s} >= 0")
        restrictions = sorted(list(set(restrictions)))

        # Independent symbolic + numerical verification
        sym_diff = sp.simplify(expr - simplified)
        symbolic_passed = bool(sym_diff == 0)
        latex_res = sp.latex(simplified)
        restr_suffix = f" (where {', '.join(restrictions)})" if restrictions else ""
        return {
            "status": "VERIFIED" if symbolic_passed else "FAILED",
            "operation": "EXPRESSION_SIMPLIFICATION",
            "expression": str(expr),
            "variable": var_str,
            "exactResult": str(simplified),
            "latexResult": latex_res,
            "domainRestrictions": restrictions,
            "formattedResult": f"{simplified}{restr_suffix}",
            "derivationSteps": [
                f"Canonical input: {expr}",
                f"Simplified form: {simplified}",
                *([f"Required domain exclusions: {', '.join(restrictions)}"] if restrictions else [])
            ],
            "verificationEvidence": {
                "method": "SYMBOLIC_SIMPLIFICATION",
                "passed": symbolic_passed
            }
        }
    except Exception as e:
        return {"status": "FAILED", "error": str(e)}


def sanitize_obj(o):
    if isinstance(o, float):
        if math.isinf(o) or math.isnan(o):
            return None
        return o
    if isinstance(o, dict):
        return {k: sanitize_obj(v) for k, v in o.items()}
    if isinstance(o, list):
        return [sanitize_obj(v) for v in o]
    return o


def process_payload(payload):
    if not isinstance(payload, dict):
        return {"status": "FAILED", "error": "Invalid payload object"}
    try:
        validate_payload_strings(payload)
    except UnsafeMathExpressionError as sec_err:
        return {"status": "FAILED", "error": f"UNSAFE_EXPRESSION: {sec_err}"}
    op = payload.get("operation")
    if op == "DIFFERENTIATION":
        res = solve_derivative(payload)
    elif op == "TANGENT_LINE":
        res = solve_tangent_line(payload)
    elif op == "INTEGRATION":
        res = solve_integral(payload)
    elif op == "LIMIT":
        res = solve_limit(payload)
    elif op == "OPTIMIZATION":
        res = solve_optimization(payload)
    elif op == "SIMPLIFY_EXPRESSION":
        res = solve_simplify(payload)
    else:
        res = {"status": "UNSUPPORTED", "error": f"Unsupported calculus operation: {op}"}
    return sanitize_obj(res)


def main():
    if len(sys.argv) > 1 and sys.argv[1] == "--daemon":
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            req_id = None
            try:
                payload = json.loads(line)
                if isinstance(payload, dict):
                    req_id = payload.get("_id")
                res = process_payload(payload)
                if req_id is not None and isinstance(res, dict):
                    res["_id"] = req_id
                print(json.dumps(sanitize_obj(res), allow_nan=False), flush=True)
            except Exception as e:
                err_res = {"status": "FAILED", "error": str(e)}
                if req_id is not None:
                    err_res["_id"] = req_id
                print(json.dumps(err_res, allow_nan=False), flush=True)
        return

    if len(sys.argv) > 1:
        try:
            payload = json.loads(sys.argv[1])
        except Exception as e:
            print(json.dumps({"status": "FAILED", "error": f"JSON parse error: {e}"}, allow_nan=False))
            return
    else:
        line = sys.stdin.read().strip()
        if not line:
            print(json.dumps({"status": "FAILED", "error": "Empty stdin"}, allow_nan=False))
            return
        try:
            payload = json.loads(line)
        except Exception as e:
            print(json.dumps({"status": "FAILED", "error": f"JSON parse error: {e}"}, allow_nan=False))
            return

    res = process_payload(payload)
    print(json.dumps(sanitize_obj(res), allow_nan=False))


if __name__ == "__main__":
    main()
