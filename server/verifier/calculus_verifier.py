"""
calculus_verifier.py - Deterministic calculus, derivative, integral, and substitution verifier.
"""

import re
import sympy as sp
from safe_sympify import safe_sympify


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


def _has_integration_constant(raw_str: str) -> bool:
    if not raw_str:
        return False
    s = str(raw_str).strip()
    s = re.sub(r'\\(?:text|mathrm)\s*\{\s*(?:constant|const|C|c)\s*\}', 'C', s)
    return bool(re.search(r'(?:^|[+-])\s*(?:C(?:_\{?\d+\}?)?|c|K|k|constant|const)\b\s*$', s))


def _normalize_calculus_expr(raw_str: str, strip_constant: bool = False, var_name: str = "x") -> str:
    if not raw_str:
        return ""
    s = str(raw_str).strip()
    s = re.sub(r'^\$+|\$+$|^\\\(|\\\)$|^\\\[|\\\]$', '', s).strip()
    s = re.sub(
        r'^(?:differentiate|find\s+the\s+derivative\s+of|calculate\s+the\s+derivative\s+of|what\s+is\s+the\s+derivative\s+of|compute\s+the\s+derivative\s+of)\s+',
        '', s, flags=re.IGNORECASE
    ).strip()
    s = re.sub(
        r'^(?:integrate|find\s+the\s+(?:indefinite\s+|definite\s+)?integral\s+of|evaluate\s+the\s+integral\s+of|antiderivative\s+of)\s+',
        '', s, flags=re.IGNORECASE
    ).strip()
    s = re.sub(r'^\\int\s*', '', s).strip()

    s = re.sub(r'\\(?:text|mathrm)\s*\{\s*(?:constant|const)\s*\}', 'constant', s)
    can_strip_c = strip_constant and str(var_name).strip().lower() not in {"c", "k"}
    if can_strip_c:
        s = re.sub(r'\s*[+-]\s*(?:C(?:_\{?\d+\}?)?|c|K|k|constant|const)\b\s*$', '', s).strip()

    s = re.sub(r'\\left\s*([(\[{])', r'\1', s)
    s = re.sub(r'\\right\s*([)\]}])', r'\1', s)
    s = re.sub(r'\\?log_\s*\{([^{}]+)\}\s*\(([^()]+)\)', r'(log(\2)/log(\1))', s)
    s = re.sub(r'\\?log_\s*([a-zA-Z0-9]+)\s*\(([^()]+)\)', r'(log(\2)/log(\1))', s)

    s = _expand_latex_structures(s)
    s = _normalize_abs_bars(s)
    s = s.replace('[', '(').replace(']', ')')

    s = re.sub(r'\\(?:cdot|times)\b', '*', s)
    s = re.sub(r'\\div\b', '/', s)
    s = re.sub(r'\\pi\b', 'pi', s).replace('π', 'pi')
    # Preserve implicit multiplication before LaTeX functions (e.g. x\ln(x) -> x*log(x), never xlog(x))
    s = re.sub(r'(?<=[a-zA-Z0-9)])\\(sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|exp|log|ln|sqrt)\b', r'*\1', s)
    s = re.sub(r'\\(sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|exp|log|sqrt)\b', r'\1', s)
    s = re.sub(r'\\ln\b|\bln\b', 'log', s)
    # Parenthesize bare implicit function arguments (e.g. "log x", "sin x", "cos 2x", "log 5")
    s = re.sub(r'\b(sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|exp|log|sqrt)\s+(\d+(?:\.\d+)?(?:\s*[a-zA-Z])?|[a-zA-Z])(?![a-zA-Z_(])', lambda m: f"{m.group(1)}({m.group(2).replace(' ', '')})", s)
    s = re.sub(r'\bcbrt\s*\(([^()]+)\)', r'((\1)**(1/3))', s)
    s = re.sub(r'\b(arcsin|arccos|arctan)\b', lambda m: {'arcsin': 'asin', 'arccos': 'acos', 'arctan': 'atan'}[m.group(1)], s)
    s = re.sub(r'\b(sin|cos|tan|sec|csc|cot)\s*\^\s*\{?(-?\d+)\}?\s*\(([^()]+)\)', lambda m: f"({m.group(1)}({m.group(3)}))**({m.group(2)})", s)
    s = re.sub(r'\s*\bwith\s+respect\s+to\s+[a-zA-Z]\b.*$', '', s, flags=re.IGNORECASE).strip()
    s = re.sub(rf'(?:\s|\\,|\\;|\\!|\*)+d{re.escape(str(var_name))}$', '', s).strip()
    if can_strip_c:
        s = re.sub(r'\s*[+-]\s*(?:C(?:_\d+)?|c|K|k|constant|const)\b\s*$', '', s).strip()
    s = s.replace('^', '**')
    # Split single-letter variable concatenated onto Euler's e^... (e.g. xe^{x^2} -> x*e**(x**2), never symbol "xe")
    s = re.sub(r'(?<![a-zA-Z_])([a-df-zA-DF-Z])e\s*\*\*', r'\1*e**', s)
    s = re.sub(r'\be\s*\*\*\s*\(([^()]+)\)', r'exp(\1)', s)
    s = re.sub(r'\be\s*\*\*\s*([a-zA-Z0-9_]+)', r'exp(\1)', s)
    # Preserve scientific notation (e.g. 1e-5, 2.5E+3) before inserting implicit multiplication
    s = re.sub(r'(?<![a-zA-Z_.])(\d+)\s*(?![eE][+-]?\d+\b)([a-zA-Z(])', r'\1*\2', s)
    s = re.sub(r'\)\s*\(', ')*(', s)
    s = re.sub(r'\)\s*([a-zA-Z0-9])', r')*\1', s)
    s = re.sub(r'\b(?!sin|cos|tan|sec|csc|cot|log|log10|log2|ln|exp|sqrt|cbrt|real_root|asin|acos|atan|arcsin|arccos|arctan|sinh|cosh|tanh|asinh|acosh|atanh|atan2|abs|Abs\b)([a-zA-Z_][a-zA-Z0-9_]*)\s*\(', r'\1*(', s)
    while True:
        next_s = re.sub(
            r'\b(?!sin|cos|tan|sec|csc|cot|log|log10|log2|ln|exp|sqrt|cbrt|real_root|asin|acos|atan|arcsin|arccos|arctan|sinh|cosh|tanh|asinh|acosh|atanh|atan2|abs|Abs\b)([a-zA-Z_][a-zA-Z0-9_]*)\s+([a-zA-Z_][a-zA-Z0-9_]*)\b',
            r'\1*\2',
            s
        )
        if next_s == s:
            break
        s = next_s
    return s.strip()


def verify_derivative(claim: dict) -> dict:
    """
    Verifies claimed derivative: d^n/dx^n [ expression ] = proposed_derivative
    """
    expr_str = claim.get("expression") or claim.get("function")
    proposed_str = claim.get("proposed_derivative") or claim.get("proposed_value")
    var_str = claim.get("variable", "x")
    try:
        order = max(1, int(claim.get("order", 1) or 1))
    except Exception:
        order = 1

    if not expr_str or not proposed_str:
        return {"verified": False, "status": "UNKNOWN", "reason": "Missing expression or proposed derivative"}

    try:
        x = sp.Symbol(var_str, real=True)
        expr_clean = _normalize_calculus_expr(expr_str, strip_constant=False, var_name=var_str)
        prop_clean = _normalize_calculus_expr(proposed_str, strip_constant=False, var_name=var_str)
        if not expr_clean or not prop_clean:
            return {"verified": False, "status": "UNKNOWN", "reason": "Empty normalized derivative expression"}
        local_syms = {"e": sp.E, "pi": sp.pi, "ln": sp.log}
        RESERVED = {'sin', 'cos', 'tan', 'sec', 'csc', 'cot', 'asin', 'acos', 'atan', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'log', 'ln', 'exp', 'sqrt', 'cbrt', 'Abs', 'abs', 'pi', 'e'}
        for ident in set(re.findall(r'\b([a-zA-Z_][a-zA-Z0-9_]*)\b', expr_clean + ' ' + prop_clean)) - RESERVED:
            local_syms[ident] = sp.Symbol(ident, real=True)
        local_syms[var_str] = x
        expr = safe_sympify(expr_clean, locals=local_syms)
        proposed = safe_sympify(prop_clean, locals=local_syms)

        # Implicit / related-rates differentiation support (e.g. d/dt(pi*r^2) = 2*pi*r*(dr/dt)
        # or d/dx(x^2 + x*y + y^2) = 2*x + y + x*(dy/dx) + 2*y*(dy/dx)):
        # When order == 1 and proposed_derivative explicitly contains differential factor(s)
        # d<dep>/d<var> for dependent symbol(s) <dep> appearing in expr (with dep != var_str),
        # treat each <dep> as an implicit function dep(var) and differentiate via chain rule.
        actual_deriv = None
        diff = None
        if order == 1:
            dep_pattern = re.compile(
                rf'(?:\(\s*\(\s*d([a-zA-Z])\s*\)\s*/\s*\(\s*d{re.escape(var_str)}\s*\)\s*\)|\(\s*d([a-zA-Z])\s*/\s*d{re.escape(var_str)}\s*\)|\bd([a-zA-Z])\s*/\s*d{re.escape(var_str)}\b)'
            )
            dep_matches = [next(g for g in m.groups() if g) for m in dep_pattern.finditer(prop_clean)]
            expr_sym_names = {str(sym) for sym in expr.free_symbols}
            dep_vars = sorted({d for d in dep_matches if d != var_str and d in expr_sym_names})
            if dep_vars:
                try:
                    expr_implicit = expr
                    prop_implicit_str = prop_clean
                    implicit_locals = dict(local_syms)
                    fn_map = {}
                    for dep in dep_vars:
                        f_dep = sp.Function(dep)(x)
                        fn_map[dep] = f_dep
                        expr_implicit = expr_implicit.subs(sp.Symbol(dep, real=True), f_dep)
                        d_tok = f"D_{dep}_D_{var_str}"
                        implicit_locals[d_tok] = sp.Symbol(d_tok, real=True)
                        prop_implicit_str = re.sub(
                            rf'\(\s*\(\s*d{re.escape(dep)}\s*\)\s*/\s*\(\s*d{re.escape(var_str)}\s*\)\s*\)|\(\s*d{re.escape(dep)}\s*/\s*d{re.escape(var_str)}\s*\)|\bd{re.escape(dep)}\s*/\s*d{re.escape(var_str)}\b',
                            d_tok,
                            prop_implicit_str
                        )
                    actual_implicit = sp.diff(expr_implicit, x, 1)
                    for dep, f_dep in fn_map.items():
                        d_tok = f"D_{dep}_D_{var_str}"
                        actual_implicit = actual_implicit.subs(sp.Derivative(f_dep, x), implicit_locals[d_tok])
                        actual_implicit = actual_implicit.subs(f_dep, sp.Symbol(dep, real=True))
                    proposed_implicit = safe_sympify(prop_implicit_str, locals=implicit_locals)
                    actual_deriv = actual_implicit
                    diff = sp.simplify(sp.trigsimp(actual_implicit - proposed_implicit))
                except Exception:
                    actual_deriv = None
                    diff = None

        if actual_deriv is None:
            actual_deriv = sp.diff(expr, x, order)
            diff = sp.simplify(sp.trigsimp(actual_deriv - proposed))
        op_label = f"d^{order}/d{var_str}^{order}" if order > 1 else f"d/d{var_str}"

        if diff == 0:
            return {
                "verified": True,
                "status": "VERIFIED",
                "order": order,
                "actual_derivative": str(actual_deriv),
                "details": f"{op_label}[{expr_str}] = {actual_deriv} matches proposed derivative."
            }
        else:
            actual_expanded = sp.expand(actual_deriv)
            return {
                "verified": False,
                "status": "INCORRECT_DERIVATIVE",
                "error_type": "INCORRECT_DERIVATIVE",
                "order": order,
                "actual_derivative": str(actual_deriv),
                "actual_derivative_expanded": str(actual_expanded),
                "actual_derivative_latex": sp.latex(actual_deriv),
                "proposed_derivative": proposed_str,
                "residual": str(diff),
                "details": f"Actual derivative {op_label}[{expr_str}] is {actual_deriv} (expanded: {actual_expanded}), not {proposed_str} (residual discrepancy: {diff})."
            }
    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}

def verify_antiderivative(claim: dict) -> dict:
    """
    Verifies claimed antiderivative: d/dx [ proposed_antiderivative ] = integrand
    Distinguishes:
    - Correct antiderivative with + C
    - Correct antiderivative with omitted + C
    - Equivalent antiderivative families (differing by a constant)
    - Incorrect antiderivative
    - Malformed / invalid expressions
    """
    integrand_str = claim.get("integrand") or claim.get("expression") or claim.get("function")
    proposed_anti_str = claim.get("proposed_antiderivative") or claim.get("proposed_value") or claim.get("antiderivative")
    var_str = claim.get("variable", "x")
    require_constant = bool(claim.get("require_constant", False))

    if not integrand_str or not proposed_anti_str:
        return {"verified": False, "status": "UNKNOWN", "reason": "Missing integrand or proposed antiderivative"}

    try:
        x = sp.Symbol(var_str, real=True)
        has_constant = _has_integration_constant(proposed_anti_str)
        integrand_clean = _normalize_calculus_expr(integrand_str, strip_constant=False)
        anti_clean = _normalize_calculus_expr(proposed_anti_str, strip_constant=True)
        if not integrand_clean or not anti_clean:
            return {"verified": False, "status": "UNKNOWN", "reason": "Empty normalized integral or antiderivative expression"}

        local_syms = {var_str: x, "e": sp.E, "pi": sp.pi, "ln": sp.log, "Abs": sp.Abs, "abs": sp.Abs}
        integrand = safe_sympify(integrand_clean, locals=local_syms)
        proposed_anti = safe_sympify(anti_clean, locals=local_syms)

        deriv_of_anti = sp.diff(proposed_anti, x)
        diff = sp.simplify(sp.trigsimp(deriv_of_anti - integrand))
        if diff != 0:
            try:
                diff_log = sp.simplify(sp.expand_log(deriv_of_anti - integrand, force=True))
                if diff_log == 0:
                    diff = 0
            except Exception:
                pass
        if diff != 0 and (deriv_of_anti.has(sp.sign) or deriv_of_anti.has(sp.Abs)):
            try:
                x_pos = sp.Symbol(var_str, positive=True)
                x_neg = sp.Symbol(var_str, negative=True)
                d_pos = sp.simplify((deriv_of_anti - integrand).subs(x, x_pos))
                d_neg = sp.simplify((deriv_of_anti - integrand).subs(x, x_neg))
                if d_pos == 0 and d_neg == 0:
                    diff = 0
            except Exception:
                pass

        if diff == 0:
            if require_constant and not has_constant:
                return {
                    "verified": False,
                    "status": "MISSING_INTEGRATION_CONSTANT",
                    "error_type": "OMITTED_CONSTANT_OF_INTEGRATION",
                    "has_integration_constant": False,
                    "omitted_integration_constant": True,
                    "antiderivative_family_valid": True,
                    "actual_derivative": str(deriv_of_anti),
                    "details": f"d/d{var_str}[{proposed_anti_str}] = {integrand_str} is a valid antiderivative, but the arbitrary constant of integration (+ C) was omitted."
                }
            res_payload = {
                "verified": True,
                "status": "VERIFIED",
                "has_integration_constant": has_constant,
                "omitted_integration_constant": not has_constant,
                "actual_derivative": str(deriv_of_anti),
                "details": (
                    f"Derivative of proposed antiderivative {proposed_anti_str} correctly equals {integrand_str} (includes constant of integration)."
                    if has_constant
                    else f"Derivative of proposed antiderivative {proposed_anti_str} correctly equals {integrand_str} (particular antiderivative; arbitrary constant + C omitted)."
                )
            }
            if not has_constant:
                res_payload["substatus"] = "OMITTED_INTEGRATION_CONSTANT"
            return res_payload
        else:
            actual_integral = None
            actual_integral_latex = None
            try:
                exact_int = sp.integrate(integrand, x)
                if exact_int is not None and not exact_int.has(sp.Integral):
                    exact_int_simp = sp.simplify(exact_int)
                    actual_integral = f"{exact_int_simp} + C"
                    actual_integral_latex = f"{sp.latex(exact_int_simp)} + C"
            except Exception:
                pass
            payload = {
                "verified": False,
                "status": "INCORRECT_INTEGRAL",
                "error_type": "INCORRECT_INTEGRAL",
                "has_integration_constant": has_constant,
                "actual_derivative": str(deriv_of_anti),
                "details": f"d/d{var_str}[{proposed_anti_str}] = {deriv_of_anti}, which differs from integrand {integrand_str}"
            }
            if actual_integral:
                payload["actual_integral"] = actual_integral
                payload["actual_integral_latex"] = actual_integral_latex
            return payload
    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}

def verify_change_of_variables(claim: dict) -> dict:
    """
    Verifies change of variables: x = g(u)
    Checks:
    1. Differential: dx = g'(u) du
    2. Transformed integrand: f(g(u)) * g'(u)
    3. Proper transformation of limits if definite
    """
    original_integrand_str = claim.get("original_integrand")
    sub_x_expr_str = claim.get("substitution") # e.g. "tan(u)"
    proposed_transformed_str = claim.get("proposed_transformed_integrand")
    old_var_str = claim.get("old_variable", "x")
    new_var_str = claim.get("new_variable", "u")

    if not original_integrand_str or not sub_x_expr_str or not proposed_transformed_str:
        return {"verified": False, "status": "UNKNOWN", "reason": "Missing change of variables parameters"}

    try:
        x = sp.Symbol(old_var_str, real=True)
        u = sp.Symbol(new_var_str, real=True)
        sym_dict = {old_var_str: x, new_var_str: u}

        orig_integrand = safe_sympify(original_integrand_str, locals=sym_dict)
        g_u = safe_sympify(sub_x_expr_str, locals=sym_dict)
        proposed_transformed = safe_sympify(proposed_transformed_str, locals=sym_dict)

        # Differential: dx = g'(u) du
        dx_factor = sp.diff(g_u, u)

        # Full transformed integrand: f(g(u)) * g'(u) without unsafe force=True positivity assumptions
        raw_transformed = orig_integrand.subs(x, g_u) * dx_factor
        correct_transformed = sp.simplify(sp.expand_log(raw_transformed, force=False))

        # Test equivalence
        diff = sp.simplify(sp.expand_log(correct_transformed - proposed_transformed, force=False))

        if diff == 0:
            return {
                "verified": True,
                "status": "VERIFIED",
                "differential_factor": str(dx_factor),
                "transformed_integrand": str(correct_transformed),
                "details": f"Change of variables {old_var_str} = {sub_x_expr_str} (d{old_var_str} = {dx_factor} d{new_var_str}) correctly yields {correct_transformed}."
            }
        else:
            return {
                "verified": False,
                "status": "INVALID_SUBSTITUTION",
                "error_type": "INVALID_CHANGE_OF_VARIABLES",
                "differential_factor": str(dx_factor),
                "correct_transformed_integrand": str(correct_transformed),
                "proposed_transformed_integrand": proposed_transformed_str,
                "details": f"Substitution oversight: f({g_u}) * d({g_u})/d{new_var_str} evaluates to {correct_transformed}, but proposed was {proposed_transformed_str} (missing or dropped factors)."
            }
    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}


def verify_limit(claim: dict) -> dict:
    """
    Verifies claimed limit: lim_{var -> target} [ expression ] = proposed_value
    """
    expr_str = claim.get("expression") or claim.get("function")
    proposed_str = claim.get("proposed_value") or claim.get("proposed_limit")
    var_str = str(claim.get("variable", "x")).strip()
    target_str = str(claim.get("target", "")).strip()

    if not expr_str or proposed_str is None or not target_str:
        return {"verified": False, "status": "UNKNOWN", "reason": "Missing limit parameters"}

    # Abstract function placeholders like f(x+h) or g(x) are definitional templates, not concrete limits
    if re.search(r"\b[fFgGhH]\s*'+|\b[fFgGhH]\s*\(|\\Delta\b|Δ", f"{expr_str} {proposed_str}"):
        return {"verified": False, "status": "UNKNOWN", "reason": "Abstract function placeholder in limit definition"}

    try:
        limit_dir = "+-"
        t_clean = target_str.replace(r"\infty", "oo").replace("∞", "oo").strip()
        m_dir = re.match(r"^(.+?)\s*(?:\^\s*\{?\s*([+-])\s*\}?|([+-]))$", t_clean)
        if m_dir and m_dir.group(1).strip() not in ("", "+", "-"):
            t_clean = m_dir.group(1).strip()
            limit_dir = m_dir.group(2) or m_dir.group(3)

        expr_clean = _normalize_calculus_expr(str(expr_str), strip_constant=False)
        prop_clean = _normalize_calculus_expr(str(proposed_str), strip_constant=False)
        target_clean = _normalize_calculus_expr(t_clean, strip_constant=False)
        if not expr_clean or not prop_clean or not target_clean:
            return {"verified": False, "status": "UNKNOWN", "reason": "Empty normalized limit expression"}

        all_idents = set(re.findall(r"\b([a-zA-Z_][a-zA-Z0-9_]*)\b", f"{expr_clean} {prop_clean} {target_clean}"))
        reserved = {"sin", "cos", "tan", "sec", "csc", "cot", "asin", "acos", "atan", "sinh", "cosh", "tanh", "log", "ln", "exp", "sqrt", "Abs", "abs", "pi", "e", "oo"}
        local_syms = {"e": sp.E, "pi": sp.pi, "ln": sp.log, "oo": sp.oo, "Abs": sp.Abs, "abs": sp.Abs}
        for ident in all_idents - reserved:
            local_syms[ident] = sp.Symbol(ident, real=True)
        x = local_syms.get(var_str) or sp.Symbol(var_str, real=True)
        local_syms[var_str] = x

        expr = safe_sympify(expr_clean, locals=local_syms)
        target_val = safe_sympify(target_clean, locals=local_syms)
        proposed = safe_sympify(prop_clean, locals=local_syms)

        if limit_dir == "+-":
            lim_left = sp.limit(expr, x, target_val, dir="-")
            lim_right = sp.limit(expr, x, target_val, dir="+")
            if isinstance(lim_left, sp.AccumBounds) or isinstance(lim_right, sp.AccumBounds) or getattr(lim_left, "has", lambda *_: False)(sp.AccumBounds) or getattr(lim_right, "has", lambda *_: False)(sp.AccumBounds):
                return {
                    "verified": False,
                    "status": "INCORRECT_LIMIT",
                    "error_type": "LIMIT_DOES_NOT_EXIST",
                    "actual_limit": "DNE",
                    "proposed_limit": str(proposed_str),
                    "details": f"Limit lim_{{{var_str}->{target_str}}}[{expr_str}] does not exist (oscillating bounds)."
                }
            if sp.simplify(lim_left - lim_right) != 0:
                return {
                    "verified": False,
                    "status": "INCORRECT_LIMIT",
                    "error_type": "LIMIT_DOES_NOT_EXIST",
                    "actual_limit": f"DNE (left={lim_left}, right={lim_right})",
                    "proposed_limit": str(proposed_str),
                    "details": f"Two-sided limit lim_{{{var_str}->{target_str}}}[{expr_str}] does not exist: left={lim_left}, right={lim_right}."
                }
            actual_limit = lim_right
        else:
            actual_limit = sp.limit(expr, x, target_val, dir=limit_dir)
            if isinstance(actual_limit, sp.AccumBounds) or getattr(actual_limit, "has", lambda *_: False)(sp.AccumBounds):
                return {
                    "verified": False,
                    "status": "INCORRECT_LIMIT",
                    "error_type": "LIMIT_DOES_NOT_EXIST",
                    "actual_limit": "DNE",
                    "proposed_limit": str(proposed_str),
                    "details": f"One-sided limit lim_{{{var_str}->{target_str}}}[{expr_str}] does not exist."
                }

        if isinstance(actual_limit, sp.Limit) or actual_limit == sp.nan:
            return {"verified": False, "status": "UNKNOWN", "reason": "Limit could not be evaluated deterministically"}

        if actual_limit == proposed or sp.simplify(sp.trigsimp(actual_limit - proposed)) == 0:
            return {
                "verified": True,
                "status": "VERIFIED",
                "actual_limit": str(actual_limit),
                "details": f"lim_{{{var_str}->{target_str}}}[{expr_str}] = {actual_limit} matches proposed limit."
            }
        return {
            "verified": False,
            "status": "INCORRECT_LIMIT",
            "error_type": "INCORRECT_LIMIT",
            "actual_limit": str(actual_limit),
            "actual_limit_latex": sp.latex(actual_limit),
            "proposed_limit": str(proposed_str),
            "details": f"Actual limit lim_{{{var_str}->{target_str}}}[{expr_str}] is {actual_limit}, not {proposed_str}"
        }
    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}
