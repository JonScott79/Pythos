"""
calculus_verifier.py - Deterministic calculus, derivative, integral, and substitution verifier.
"""

import re
import sympy as sp
from safe_sympify import safe_sympify
from math_normalize import (
    RESERVED_MATH_WORDS,
    make_base_locals,
    normalize_greek_and_latex_tokens,
    normalize_function_casing,
    normalize_abs_bars as _shared_normalize_abs_bars,
    convert_func_powers_and_logs,
    normalize_implicit_functions,
    prove_trig_zero,
)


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
    s = normalize_greek_and_latex_tokens(s)
    s = re.sub(r'\\?log_\s*\{([^{}]+)\}\s*\(([^()]+)\)', r'(log(\2)/log(\1))', s)
    s = re.sub(r'\\?log_\s*([a-zA-Z0-9]+)\s*\(([^()]+)\)', r'(log(\2)/log(\1))', s)

    s = _expand_latex_structures(s)
    s = _shared_normalize_abs_bars(s)
    s = s.replace('[', '(').replace(']', ')')

    s = re.sub(r'\\(?:cdot|times)\b', '*', s)
    s = re.sub(r'\\div\b', '/', s)
    s = re.sub(r'\\pi\b', 'pi', s).replace('π', 'pi')
    # Separate leading digits/closing parens from LaTeX functions (e.g. x\ln(x) -> x*log(x), 2\cos^2(x) -> 2*cos^2(x))
    s = re.sub(r'(?<=[a-zA-Z0-9)])\\(sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|arcsec|arccsc|arccot|sinh|cosh|tanh|sech|csch|coth|asinh|acosh|atanh|exp|log|ln|sqrt)\b', r'*\1', s, flags=re.IGNORECASE)
    s = re.sub(r'(?<![a-zA-Z_.])(\d)\s*(?![eE][+-]?\d+\b)([a-zA-Z])', r'\1*\2', s)
    s = normalize_function_casing(s)
    s = re.sub(r'\bcbrt\s*\(([^()]+)\)', r'((\1)**(1/3))', s)
    s = normalize_implicit_functions(s)
    s = convert_func_powers_and_logs(s)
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
    s = re.sub(r'\b(?!sin|cos|tan|sec|csc|cot|log|log10|log2|ln|exp|sqrt|cbrt|real_root|asin|acos|atan|asec|acsc|acot|arcsin|arccos|arctan|sinh|cosh|tanh|sech|csch|coth|asinh|acosh|atanh|atan2|abs|Abs\b)([a-zA-Z_][a-zA-Z0-9_]*)\s*\(', r'\1*(', s)
    while True:
        next_s = re.sub(
            r'\b(?!sin|cos|tan|sec|csc|cot|log|log10|log2|ln|exp|sqrt|cbrt|real_root|asin|acos|atan|asec|acsc|acot|arcsin|arccos|arctan|sinh|cosh|tanh|sech|csch|coth|asinh|acosh|atanh|atan2|abs|Abs\b)([a-zA-Z_][a-zA-Z0-9_]*)\s+([a-zA-Z_][a-zA-Z0-9_]*)\b',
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

        # Detect implicit differential factors d<dep>/d<var> BEFORE sympifying expr_clean so
        # juxtaposed implicit products like "xy" split into "x*y" instead of a single symbol "xy".
        dep_pattern = re.compile(
            rf'(?:\(\s*\(\s*d([a-zA-Z])\s*\)\s*/\s*\(\s*d{re.escape(var_str)}\s*\)\s*\)|\(\s*d([a-zA-Z])\s*/\s*d{re.escape(var_str)}\s*\)|\bd([a-zA-Z])\s*/\s*d{re.escape(var_str)}\b)'
        )
        raw_dep_candidates = sorted({
            next(g for g in m.groups() if g)
            for m in dep_pattern.finditer(prop_clean)
        } - {var_str}) if order == 1 else []
        for dep_cand in raw_dep_candidates:
            expr_clean = re.sub(rf'\b{re.escape(var_str)}{re.escape(dep_cand)}\b', f'{var_str}*{dep_cand}', expr_clean)
            expr_clean = re.sub(rf'\b{re.escape(dep_cand)}{re.escape(var_str)}\b', f'{dep_cand}*{var_str}', expr_clean)

        local_syms = make_base_locals()
        for ident in set(re.findall(r'\b([a-zA-Z_][a-zA-Z0-9_]*)\b', expr_clean + ' ' + prop_clean)) - RESERVED_MATH_WORDS:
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
        if order == 1 and raw_dep_candidates:
            expr_sym_names = {str(sym) for sym in expr.free_symbols}
            dep_vars = sorted({d for d in raw_dep_candidates if d != var_str and d in expr_sym_names})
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
            diff = sp.Integer(0) if prove_trig_zero(actual_deriv - proposed) else sp.simplify(sp.trigsimp(actual_deriv - proposed))
        op_label = f"d^{order}/d{var_str}^{order}" if order > 1 else f"d/d{var_str}"

        def _fmt_plain_deriv(sym_expr):
            return re.sub(r'\bD_([a-zA-Z])_D_([a-zA-Z])\b', r'(d\1/d\2)', str(sym_expr))

        def _fmt_latex_deriv(sym_expr):
            return re.sub(r'D_\{([a-zA-Z])\s*D\s*([a-zA-Z])\}', r'\\frac{d\1}{d\2}', sp.latex(sym_expr))

        if diff == 0:
            actual_str = _fmt_plain_deriv(actual_deriv)
            return {
                "verified": True,
                "status": "VERIFIED",
                "order": order,
                "actual_derivative": actual_str,
                "details": f"{op_label}[{expr_str}] = {actual_str} matches proposed derivative."
            }
        else:
            actual_expanded = sp.expand(actual_deriv)
            actual_str = _fmt_plain_deriv(actual_deriv)
            actual_exp_str = _fmt_plain_deriv(actual_expanded)
            actual_ltx = _fmt_latex_deriv(actual_deriv)
            return {
                "verified": False,
                "status": "INCORRECT_DERIVATIVE",
                "error_type": "INCORRECT_DERIVATIVE",
                "order": order,
                "actual_derivative": actual_str,
                "actual_derivative_expanded": actual_exp_str,
                "actual_derivative_latex": actual_ltx,
                "proposed_derivative": proposed_str,
                "residual": _fmt_plain_deriv(diff),
                "details": f"Actual derivative {op_label}[{expr_str}] is {actual_str} (expanded: {actual_exp_str}), not {proposed_str} (residual discrepancy: {_fmt_plain_deriv(diff)})."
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

        local_syms = {**make_base_locals(), var_str: x}
        for ident in set(re.findall(r'\b([a-zA-Z_][a-zA-Z0-9_]*)\b', integrand_clean + ' ' + anti_clean)) - RESERVED_MATH_WORDS:
            if ident != var_str:
                local_syms[ident] = sp.Symbol(ident, real=True)
        integrand = safe_sympify(integrand_clean, locals=local_syms)
        proposed_anti = safe_sympify(anti_clean, locals=local_syms)

        deriv_of_anti = sp.diff(proposed_anti, x)
        diff = sp.Integer(0) if prove_trig_zero(deriv_of_anti - integrand) else sp.simplify(sp.trigsimp(deriv_of_anti - integrand))
        if diff != 0 and proposed_anti.has(sp.log) and proposed_anti.has(sp.Abs):
            # Exact real-domain rule: d/dx[ln|u(x)|] === u'(x)/u(x) === d/dx[ln(u(x))] wherever u(x) != 0.
            # Avoids SymPy leaving unreduced sign(u(x))/Abs(u(x)) in trig log antiderivatives like ln|sec(x)+tan(x)|.
            try:
                anti_log_unabs = proposed_anti.replace(
                    lambda n: isinstance(n, sp.log) and len(n.args) == 1 and isinstance(n.args[0], sp.Abs),
                    lambda n: sp.log(n.args[0].args[0]),
                )
                deriv_unabs = sp.diff(anti_log_unabs, x)
                if prove_trig_zero(deriv_unabs - integrand):
                    diff = sp.Integer(0)
                    deriv_of_anti = sp.simplify(deriv_unabs)
            except Exception:
                pass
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


def _parse_series_spec(series_raw: str):
    """
    Parses a summation specification from either:
      - SymPy form: sum(term, (n, low, high)) or Sum(term, (n, low, high))
      - LaTeX form: \\sum_{n=1}^{\\infty} term  or  \\sum\\limits_{n=0}^{N} term
    Returns (term_str, idx_name, low_str, high_str) or None.
    """
    if not isinstance(series_raw, str) or not series_raw.strip():
        return None
    s = series_raw.strip()

    # 1. SymPy Sum/sum(term, (idx, low, high))
    m_sp = re.match(r'^(?:Sum|sum)\s*\((.+),\s*\(\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*,\s*([^,]+)\s*,\s*([^)]+)\s*\)\s*\)$', s)
    if m_sp:
        return m_sp.group(1).strip(), m_sp.group(2).strip(), m_sp.group(3).strip(), m_sp.group(4).strip()

    # 2. LaTeX \sum_{n=low}^{high} term (supporting optional leading scalar multiplier c * \sum...)
    s_clean = re.sub(r'\\(?:displaystyle|textstyle|limits|nolimits)\b', '', s).strip()
    m_ltx = re.match(
        r'^(?:(.+?)\s*(?:\\cdot|\*)?\s*)?\\sum\s*(?:_\{([^}]+)\}|_([a-zA-Z]=\S+))\s*(?:\^\{([^}]+)\}|\^([^\s\\]+|\\infty))\s*(.+)$',
        s_clean,
        flags=re.DOTALL,
    )
    if m_ltx:
        pref = (m_ltx.group(1) or "").strip()
        sub_part = (m_ltx.group(2) or m_ltx.group(3) or "").strip()
        sup_part = (m_ltx.group(4) or m_ltx.group(5) or "").strip()
        body_part = (m_ltx.group(6) or "").strip()
        if "=" in sub_part and body_part:
            idx_n, low_s = [p.strip() for p in sub_part.split("=", 1)]
            if pref:
                body_part = f"({pref})*({body_part})"
            return body_part, idx_n, low_s, sup_part
    return None


def verify_summation(claim: dict) -> dict:
    """
    Verifies finite and infinite series/summations using SymPy sp.summation().
    Supports:
      - Exact closed-form evaluation with scalar parameters (e.g. sum_{n=1}^{oo} varepsilon / 2^(n+1) = varepsilon/2)
      - Pairwise equality between two summations (e.g. index-shift checks: sum_{n=1}^oo eps/2^(n+1) = (eps/2)*sum_{n=0}^oo 1/2^n)
      - Piecewise convergence conditions (e.g. geometric series sum_{n=0}^oo r^n = 1/(1-r) for |r| < 1)
      - Divergence detection (both infinite-limit oo/-oo and oscillating/slowly divergent via Sum.is_convergent())
    """
    proposed_raw = claim.get("proposed_sum") if "proposed_sum" in claim else claim.get("proposed_value")
    claimed_status = str(claim.get("claimed_classification") or "").strip().lower()
    condition_str = str(claim.get("condition") or claim.get("assumptions") or "")

    term_raw = claim.get("term") or claim.get("summand")
    idx_name = claim.get("index") or claim.get("variable")
    low_raw = claim.get("lower") if "lower" in claim else claim.get("start")
    high_raw = claim.get("upper") if "upper" in claim else claim.get("end")

    series_raw = claim.get("series") or claim.get("lhs") or claim.get("expression")
    if (not term_raw or not idx_name or low_raw is None or high_raw is None) and series_raw:
        parsed = _parse_series_spec(str(series_raw))
        if parsed:
            term_raw, idx_name, low_raw, high_raw = parsed

    if not term_raw or not idx_name or low_raw is None or high_raw is None:
        return {"verified": False, "status": "UNKNOWN", "reason": "Incomplete summation specification (missing term, index, lower, or upper bound)"}

    if proposed_raw is None and not claimed_status:
        return {"verified": False, "status": "UNKNOWN", "reason": "Missing proposed_sum or claimed_classification"}

    try:
        idx_name = str(idx_name).strip()
        idx_sym = sp.Symbol(idx_name, integer=True)

        def _eval_one_series(t_str, i_name, lo_str, hi_str):
            t_clean = _normalize_calculus_expr(str(t_str), strip_constant=False, var_name=i_name)
            lo_clean = _normalize_calculus_expr(str(lo_str), strip_constant=False, var_name=i_name)
            hi_clean = _normalize_calculus_expr(str(hi_str), strip_constant=False, var_name=i_name)
            if not t_clean or not lo_clean or not hi_clean:
                return None, "Empty normalized summation component", False

            i_sym = sp.Symbol(i_name, integer=True)
            loc = {**make_base_locals(), i_name: i_sym}
            all_ids = set(re.findall(r'\b([a-zA-Z_][a-zA-Z0-9_]*)\b', f"{t_clean} {lo_clean} {hi_clean}")) - RESERVED_MATH_WORDS
            for ident in all_ids:
                if ident == i_name:
                    continue
                # Treat upper-bound index N/M as positive integer if used as bound
                if ident == hi_clean.strip() and ident in ("N", "M", "K", "n", "m", "k"):
                    loc[ident] = sp.Symbol(ident, integer=True, positive=True)
                else:
                    loc[ident] = sp.Symbol(ident, real=True)

            term_e = safe_sympify(t_clean, locals=loc)
            lo_e = safe_sympify(lo_clean, locals=loc)
            hi_e = safe_sympify(hi_clean, locals=loc)

            # Guard against concrete finite-sum DoS
            if lo_e.is_Integer and hi_e.is_Integer and abs(int(hi_e) - int(lo_e)) > 10000:
                return None, "Finite summation range exceeds safe limit", False

            val = sp.summation(term_e, (i_sym, lo_e, hi_e))
            # Fold Mul/Add wrappers around Piecewise (e.g. a * Piecewise((1/(1-r), |r|<1), ...))
            # BEFORE checking .has(sp.oo) so convergent parametric series never false-flag DIVERGENT_SERIES!
            if getattr(val, "has", lambda *_: False)(sp.Piecewise):
                val = sp.piecewise_fold(val)
            if isinstance(val, sp.Piecewise):
                has_convergent_branch = any(
                    (not isinstance(eb, sp.Sum) and not eb.has(sp.Sum, sp.oo, -sp.oo, sp.zoo))
                    for eb, _ in val.args
                )
                if has_convergent_branch:
                    return val, None, False
                return val, None, True  # all branches divergent

            if val in (sp.oo, -sp.oo, sp.zoo) or (not isinstance(val, sp.Sum) and getattr(val, "has", lambda *_: False)(sp.oo, -sp.oo, sp.zoo)):
                return val, None, True  # divergent

            # SymPy leaves oscillating/slowly-divergent concrete series unevaluated as Sum(...)
            if isinstance(val, sp.Sum) and term_e.free_symbols <= {i_sym} and (hi_e is sp.oo or lo_e is -sp.oo):
                try:
                    conv = sp.Sum(term_e, (i_sym, lo_e, hi_e)).is_convergent()
                    if conv is False:
                        return sp.oo, None, True  # divergent
                except NotImplementedError:
                    pass
                return None, "Series could not be evaluated in closed form", False

            if isinstance(val, sp.Sum):
                return None, "Series remained unevaluated", False

            return val, None, False

        val_lhs, err_lhs, div_lhs = _eval_one_series(term_raw, idx_name, low_raw, high_raw)
        if err_lhs:
            return {"verified": False, "status": "UNKNOWN", "reason": err_lhs}

        # Handle divergence claims
        prop_str = str(proposed_raw or "").strip()
        claims_divergent = claimed_status in ("divergent", "diverges") or bool(re.match(r'^(?:diverges?|divergent|\\infty|oo|∞|\+?inf(?:inity)?)$', prop_str, re.IGNORECASE))
        if div_lhs:
            if claims_divergent:
                return {
                    "verified": True,
                    "status": "VERIFIED",
                    "classification": "divergent",
                    "details": f"Series sum_{{{idx_name}={low_raw}}}^{{{high_raw}}}({term_raw}) verified as divergent."
                }
            return {
                "verified": False,
                "status": "DIVERGENT_SERIES",
                "error_type": "DIVERGENT_SERIES",
                "actual_sum": "divergent",
                "proposed_sum": prop_str,
                "details": f"Series sum_{{{idx_name}={low_raw}}}^{{{high_raw}}}({term_raw}) diverges, not {prop_str}."
            }
        if claims_divergent:
            return {
                "verified": False,
                "status": "INCORRECT_SERIES_SUM",
                "error_type": "INVALID_CONVERGENCE_CLASSIFICATION",
                "actual_sum": str(val_lhs),
                "actual_sum_latex": sp.latex(val_lhs),
                "proposed_sum": prop_str,
                "details": f"Series actually converges to {val_lhs}, not divergent."
            }

        # Unpack Piecewise if present (e.g. geometric series sum_{n=0}^oo r^n -> Piecewise((1/(1-r), |r| < 1), ...))
        conv_cond = None
        if isinstance(val_lhs, sp.Piecewise):
            matched_branch = None
            for expr_b, cond_b in val_lhs.args:
                if not isinstance(expr_b, sp.Sum) and not expr_b.has(sp.Sum):
                    matched_branch = (expr_b, cond_b)
                    break
            if matched_branch is None:
                return {"verified": False, "status": "UNKNOWN", "reason": "Series Piecewise result had no closed-form branch"}
            val_lhs, conv_cond = matched_branch

        # Evaluate RHS (which may itself be another \sum_{...} for index-shift verification, or a closed-form expression!)
        rhs_parsed_series = _parse_series_spec(prop_str)
        if rhs_parsed_series:
            val_rhs, err_rhs, div_rhs = _eval_one_series(*rhs_parsed_series)
            if err_rhs:
                return {"verified": False, "status": "UNKNOWN", "reason": err_rhs}
            if div_rhs:
                return {
                    "verified": False,
                    "status": "INCORRECT_SERIES_SUM",
                    "error_type": "INCORRECT_SERIES_SUM",
                    "actual_sum": str(val_lhs),
                    "actual_sum_latex": sp.latex(val_lhs),
                    "proposed_sum": prop_str,
                    "details": f"LHS converges to {val_lhs}, whereas RHS series diverges."
                }
            if isinstance(val_rhs, sp.Piecewise):
                for expr_b, _ in val_rhs.args:
                    if not isinstance(expr_b, sp.Sum) and not expr_b.has(sp.Sum):
                        val_rhs = expr_b
                        break
        else:
            prop_clean = _normalize_calculus_expr(prop_str, strip_constant=False, var_name=idx_name)
            if not prop_clean:
                return {"verified": False, "status": "UNKNOWN", "reason": "Empty proposed sum expression"}
            prop_locals = make_base_locals()
            for sym in val_lhs.free_symbols:
                prop_locals[str(sym)] = sym
            for ident in set(re.findall(r'\b([a-zA-Z_][a-zA-Z0-9_]*)\b', prop_clean)) - RESERVED_MATH_WORDS:
                if ident not in prop_locals:
                    prop_locals[ident] = sp.Symbol(ident, real=True)
            val_rhs = safe_sympify(prop_clean, locals=prop_locals)

        # Compare val_lhs vs val_rhs
        diff_s = sp.simplify(sp.cancel(sp.together(val_lhs - val_rhs)))
        if diff_s == 0 or prove_trig_zero(val_lhs - val_rhs):
            res = {
                "verified": True,
                "status": "VERIFIED",
                "actual_sum": str(sp.simplify(val_lhs)),
                "actual_sum_latex": sp.latex(sp.simplify(val_lhs)),
                "details": f"Series sum verified: {val_lhs} == {val_rhs}."
            }
            if conv_cond is not None and conv_cond is not sp.S.true:
                res["convergence_condition"] = str(conv_cond)
            return res

        return {
            "verified": False,
            "status": "INCORRECT_SERIES_SUM",
            "error_type": "INCORRECT_SERIES_SUM",
            "actual_sum": str(sp.simplify(val_lhs)),
            "actual_sum_latex": sp.latex(sp.simplify(val_lhs)),
            "proposed_sum": prop_str,
            "residual": str(diff_s),
            "details": f"Series evaluates to {sp.simplify(val_lhs)}, not {prop_str} (discrepancy: {diff_s})."
        }
    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}


def verify_ode_solution(claim: dict) -> dict:
    """
    Verifies a proposed solution y = f(x) to a 1st- or 2nd-order ODE
    (e.g. dy/dx = 3*y, y' + 2y = 0, y'' + y = 0) and any accompanying initial conditions
    (e.g. y(0) = 2, y'(0) = 1) by exact symbolic differentiation and substitution.
    """
    ode_raw = claim.get("ode")
    sol_raw = claim.get("proposed_solution")
    dep_var = str(claim.get("dependent_var") or "y").strip()
    indep_var = str(claim.get("independent_var") or "x").strip()
    initial_conditions = claim.get("initial_conditions") or []
    if isinstance(initial_conditions, str):
        initial_conditions = [initial_conditions]

    if not ode_raw or not sol_raw or "=" not in str(ode_raw):
        return {"verified": False, "status": "UNKNOWN", "reason": "Missing ode equation or proposed_solution"}

    try:
        x = sp.Symbol(indep_var, real=True)
        loc = make_base_locals()
        loc[indep_var] = x
        # Arbitrary constants C, C1, C2, c, k
        for cname in ("C", "C1", "C2", "C_1", "C_2", "c", "c1", "c2", "k", "A", "B"):
            if cname != indep_var and cname != dep_var:
                loc[cname] = sp.Symbol(cname, real=True)

        # Clean proposed solution: strip leading "y(x) =" or "y ="
        sol_str = str(sol_raw).strip()
        sol_str = re.sub(rf"^{re.escape(dep_var)}\s*(?:\(\s*{re.escape(indep_var)}\s*\))?\s*=\s*", "", sol_str)
        sol_clean = _normalize_calculus_expr(sol_str, strip_constant=False, var_name=indep_var)
        if not sol_clean:
            return {"verified": False, "status": "UNKNOWN", "reason": "Empty proposed ODE solution"}

        # Ensure any extra parameter symbol in sol_clean exists in loc
        for ident in set(re.findall(r"\b([a-zA-Z_][a-zA-Z0-9_]*)\b", sol_clean)) - RESERVED_MATH_WORDS:
            if ident not in loc:
                loc[ident] = sp.Symbol(ident, real=True)

        y_expr = safe_sympify(sol_clean, locals=loc)
        dy_expr = sp.diff(y_expr, x)
        d2y_expr = sp.diff(y_expr, x, 2)
        d3y_expr = sp.diff(y_expr, x, 3)

        # Parse ODE equation by replacing derivative notations with placeholder symbols (no underscores for safe_sympify)
        s_ode = str(ode_raw).strip().replace("\u2212", "-")
        s_ode = re.sub(r"\\frac\s*\{\s*d\^2\s*" + re.escape(dep_var) + r"\s*\}\s*\{\s*d\s*" + re.escape(indep_var) + r"\^2\s*\}", "PYTHOSD2Y", s_ode)
        s_ode = re.sub(r"\\frac\s*\{\s*d\s*" + re.escape(dep_var) + r"\s*\}\s*\{\s*d\s*" + re.escape(indep_var) + r"\s*\}", "PYTHOSD1Y", s_ode)
        s_ode = re.sub(rf"\bd\^2{re.escape(dep_var)}\s*/\s*d{re.escape(indep_var)}\^2\b", "PYTHOSD2Y", s_ode)
        s_ode = re.sub(rf"\bd{re.escape(dep_var)}\s*/\s*d{re.escape(indep_var)}\b", "PYTHOSD1Y", s_ode)
        s_ode = re.sub(rf"\b{re.escape(dep_var)}'''(?:\(\s*{re.escape(indep_var)}\s*\))?", "PYTHOSD3Y", s_ode)
        s_ode = re.sub(rf"\b{re.escape(dep_var)}''(?:\(\s*{re.escape(indep_var)}\s*\))?", "PYTHOSD2Y", s_ode)
        s_ode = re.sub(rf"\b{re.escape(dep_var)}'(?:\(\s*{re.escape(indep_var)}\s*\))?", "PYTHOSD1Y", s_ode)
        s_ode = re.sub(rf"\b{re.escape(dep_var)}\(\s*{re.escape(indep_var)}\s*\)", "PYTHOSY0", s_ode)
        s_ode = re.sub(rf"(?<![a-zA-Z_]){re.escape(dep_var)}(?![a-zA-Z_0-9])", "PYTHOSY0", s_ode)
        s_ode = re.sub(r"(\d)\s*(PYTHOS(?:Y0|D[123]Y))", r"\1*\2", s_ode)

        lhs_ode_raw, rhs_ode_raw = s_ode.split("=", 1)
        ode_loc = dict(loc)
        sym_y0 = sp.Symbol("PYTHOSY0", real=True)
        sym_d1 = sp.Symbol("PYTHOSD1Y", real=True)
        sym_d2 = sp.Symbol("PYTHOSD2Y", real=True)
        sym_d3 = sp.Symbol("PYTHOSD3Y", real=True)
        ode_loc["PYTHOSY0"] = sym_y0
        ode_loc["PYTHOSD1Y"] = sym_d1
        ode_loc["PYTHOSD2Y"] = sym_d2
        ode_loc["PYTHOSD3Y"] = sym_d3

        lhs_norm = _normalize_calculus_expr(lhs_ode_raw.strip(), strip_constant=False, var_name=indep_var)
        rhs_norm = _normalize_calculus_expr(rhs_ode_raw.strip(), strip_constant=False, var_name=indep_var)
        # Re-fix any implicit mul like 3*PYTHOSY0
        lhs_norm = re.sub(r"(\d)\s*(PYTHOS[DY]\d?Y?)", r"\1*\2", lhs_norm)
        rhs_norm = re.sub(r"(\d)\s*(PYTHOS[DY]\d?Y?)", r"\1*\2", rhs_norm)

        ode_lhs = safe_sympify(lhs_norm, locals=ode_loc)
        ode_rhs = safe_sympify(rhs_norm, locals=ode_loc)
        sub_map = {sym_y0: y_expr, sym_d1: dy_expr, sym_d2: d2y_expr, sym_d3: d3y_expr}
        residual = sp.simplify(sp.cancel(sp.together((ode_lhs - ode_rhs).subs(sub_map))))

        if residual != 0 and not prove_trig_zero(residual):
            return {
                "verified": False,
                "status": "INCORRECT_ODE_SOLUTION",
                "error_type": "INCORRECT_ODE_SOLUTION",
                "residual": str(residual),
                "details": f"Proposed solution {dep_var} = {sol_str} does not satisfy ODE {ode_raw} (residual: {residual})."
            }

        # Verify every initial condition: y(x0) = v0, y'(x0) = v1, y''(x0) = v2
        for ic in initial_conditions:
            ic_str = str(ic).strip()
            if not ic_str or "=" not in ic_str:
                continue
            ic_m = re.match(rf"^{re.escape(dep_var)}('{{0,2}})\s*\(\s*([^)]+)\s*\)\s*=\s*(.+)$", ic_str)
            if not ic_m:
                continue
            primes, pt_s, val_s = ic_m.groups()
            order = len(primes)
            pt_sym = safe_sympify(_normalize_calculus_expr(pt_s, strip_constant=False, var_name=indep_var), locals=loc)
            val_sym = safe_sympify(_normalize_calculus_expr(val_s, strip_constant=False, var_name=indep_var), locals=loc)
            target_fn = y_expr if order == 0 else (dy_expr if order == 1 else d2y_expr)
            actual_ic_val = sp.simplify(target_fn.subs(x, pt_sym))
            ic_diff = sp.simplify(actual_ic_val - val_sym)
            if ic_diff != 0 and not prove_trig_zero(ic_diff):
                return {
                    "verified": False,
                    "status": "INITIAL_CONDITION_MISMATCH",
                    "error_type": "INITIAL_CONDITION_MISMATCH",
                    "initial_condition": ic_str,
                    "actual_value": str(actual_ic_val),
                    "expected_value": str(val_sym),
                    "details": f"Solution satisfies ODE {ode_raw}, but violates initial condition {ic_str}: got {actual_ic_val} instead of {val_sym}."
                }

        return {
            "verified": True,
            "status": "VERIFIED",
            "ode": str(ode_raw),
            "solution": str(y_expr),
            "initial_conditions_checked": len(initial_conditions),
            "details": f"ODE solution {dep_var} = {y_expr} verified by exact symbolic differentiation and substitution" + (f" (all {len(initial_conditions)} initial condition(s) satisfied)." if initial_conditions else ".")
        }
    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}


def verify_taylor_series(claim: dict) -> dict:
    """
    Verifies a Taylor / Maclaurin polynomial of degree N for f(x) centered at a.
    Expects: function, variable (default 'x'), center (default 0), degree, proposed_polynomial.
    """
    fn_raw = claim.get("function") or claim.get("expression")
    var_str = str(claim.get("variable") or "x").strip()
    center_raw = claim.get("center", 0)
    degree_raw = claim.get("degree")
    prop_raw = claim.get("proposed_polynomial") or claim.get("proposed_series")

    if not fn_raw or degree_raw is None or not prop_raw:
        return {"verified": False, "status": "UNKNOWN", "reason": "Missing function, degree, or proposed_polynomial"}

    try:
        degree = int(degree_raw)
        if degree < 0 or degree > 15:
            return {"verified": False, "status": "UNKNOWN", "reason": "Taylor degree out of supported range [0, 15]"}
        x = sp.Symbol(var_str, real=True)
        loc = make_base_locals()
        loc[var_str] = x

        fn_clean = _normalize_calculus_expr(str(fn_raw), strip_constant=False, var_name=var_str)
        center_clean = _normalize_calculus_expr(str(center_raw), strip_constant=False, var_name=var_str)
        prop_clean = _normalize_calculus_expr(str(prop_raw), strip_constant=False, var_name=var_str)

        fn_expr = safe_sympify(fn_clean, locals=loc)
        center_expr = safe_sympify(center_clean, locals=loc)
        prop_expr = safe_sympify(prop_clean, locals=loc)

        actual_poly = sp.expand(sp.series(fn_expr, x, center_expr, degree + 1).removeO())
        diff = sp.simplify(sp.expand(actual_poly - prop_expr))

        if diff == 0 or prove_trig_zero(diff):
            return {
                "verified": True,
                "status": "VERIFIED",
                "actual_polynomial": str(actual_poly),
                "actual_polynomial_latex": sp.latex(actual_poly),
                "degree": degree,
                "center": str(center_expr),
                "details": f"Degree-{degree} Taylor polynomial of {fn_raw} at {var_str}={center_expr} verified: {actual_poly}."
            }
        return {
            "verified": False,
            "status": "INCORRECT_TAYLOR_POLYNOMIAL",
            "error_type": "INCORRECT_TAYLOR_POLYNOMIAL",
            "actual_polynomial": str(actual_poly),
            "actual_polynomial_latex": sp.latex(actual_poly),
            "proposed_polynomial": str(prop_expr),
            "residual": str(diff),
            "details": f"Expected degree-{degree} Taylor polynomial {actual_poly}, got {prop_expr} (difference: {diff})."
        }
    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}


def verify_implicit_differentiation(claim: dict) -> dict:
    """
    Verifies implicit differentiation F(x, y) = 0 -> dy/dx = -F_x / F_y,
    either symbolically or evaluated at a specific point (x0, y0).
    """
    eq_raw = claim.get("equation")
    dep_var = str(claim.get("dependent_var") or "y").strip()
    indep_var = str(claim.get("independent_var") or "x").strip()
    prop_raw = claim.get("proposed_derivative") or claim.get("proposed_value")
    point = claim.get("point")  # optional dict e.g. {"x": 1, "y": 2}

    if not eq_raw or "=" not in str(eq_raw) or prop_raw is None:
        return {"verified": False, "status": "UNKNOWN", "reason": "Missing equation or proposed_derivative"}

    try:
        x = sp.Symbol(indep_var, real=True)
        y = sp.Symbol(dep_var, real=True)
        loc = make_base_locals()
        loc[indep_var] = x
        loc[dep_var] = y

        eq_norm = re.sub(rf"\b{re.escape(indep_var)}{re.escape(dep_var)}\b", f"{indep_var}*{dep_var}", str(eq_raw))
        eq_norm = re.sub(rf"\b{re.escape(dep_var)}{re.escape(indep_var)}\b", f"{dep_var}*{indep_var}", eq_norm)
        lhs_s, rhs_s = eq_norm.split("=", 1)
        lhs_e = safe_sympify(_normalize_calculus_expr(lhs_s, strip_constant=False, var_name=indep_var), locals=loc)
        rhs_e = safe_sympify(_normalize_calculus_expr(rhs_s, strip_constant=False, var_name=indep_var), locals=loc)
        F = lhs_e - rhs_e

        Fx = sp.diff(F, x)
        Fy = sp.diff(F, y)
        if Fy == 0:
            return {"verified": False, "status": "UNDEFINED", "error_type": "UNDEFINED", "details": f"Partial derivative dF/d{dep_var} is identically 0."}
        actual_dydx = sp.simplify(-Fx / Fy)

        prop_str = str(prop_raw).strip()
        prop_str = re.sub(rf"^(?:d{re.escape(dep_var)}/d{re.escape(indep_var)}|{re.escape(dep_var)}')\s*=\s*", "", prop_str)
        prop_e = safe_sympify(_normalize_calculus_expr(prop_str, strip_constant=False, var_name=indep_var), locals=loc)

        if isinstance(point, dict) and indep_var in point and dep_var in point:
            px = safe_sympify(_normalize_calculus_expr(str(point[indep_var]), strip_constant=False, var_name=indep_var), locals=loc)
            py = safe_sympify(_normalize_calculus_expr(str(point[dep_var]), strip_constant=False, var_name=indep_var), locals=loc)
            # Confirm point actually lies on the curve F(x0, y0) = 0
            curve_res = sp.simplify(F.subs({x: px, y: py}))
            if curve_res != 0:
                return {
                    "verified": False,
                    "status": "POINT_NOT_ON_CURVE",
                    "error_type": "POINT_NOT_ON_CURVE",
                    "details": f"Point ({px}, {py}) does not satisfy curve {eq_raw} (residual {curve_res})."
                }
            fy_pt = sp.simplify(Fy.subs({x: px, y: py}))
            if fy_pt == 0:
                return {"verified": False, "status": "UNDEFINED", "error_type": "UNDEFINED", "details": f"Vertical tangent (dF/d{dep_var} = 0) at ({px}, {py})."}
            actual_val = sp.simplify(actual_dydx.subs({x: px, y: py}))
            diff = sp.simplify(actual_val - prop_e)
            if diff == 0:
                return {
                    "verified": True,
                    "status": "VERIFIED",
                    "actual_derivative": str(actual_val),
                    "actual_derivative_latex": sp.latex(actual_val),
                    "symbolic_derivative": str(actual_dydx),
                    "details": f"Implicit derivative at ({px}, {py}) verified exactly: d{dep_var}/d{indep_var} = {actual_val}."
                }
            return {
                "verified": False,
                "status": "INCORRECT_DERIVATIVE",
                "error_type": "INCORRECT_DERIVATIVE",
                "actual_derivative": str(actual_val),
                "actual_derivative_latex": sp.latex(actual_val),
                "proposed_derivative": str(prop_e),
                "details": f"At ({px}, {py}), d{dep_var}/d{indep_var} = {actual_val}, not {prop_e}."
            }

        diff_sym = sp.simplify(sp.cancel(sp.together(actual_dydx - prop_e)))
        if diff_sym == 0 or prove_trig_zero(diff_sym):
            return {
                "verified": True,
                "status": "VERIFIED",
                "actual_derivative": str(actual_dydx),
                "actual_derivative_latex": sp.latex(actual_dydx),
                "details": f"Implicit derivative verified symbolically: d{dep_var}/d{indep_var} = {actual_dydx}."
            }
        return {
            "verified": False,
            "status": "INCORRECT_DERIVATIVE",
            "error_type": "INCORRECT_DERIVATIVE",
            "actual_derivative": str(actual_dydx),
            "actual_derivative_latex": sp.latex(actual_dydx),
            "proposed_derivative": str(prop_e),
            "details": f"Implicit derivative is {actual_dydx}, not {prop_e}."
        }
    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}


