"""
algebra_verifier.py - Deterministic symbolic algebra, root check, and substitution verifier.
"""

import re
import sympy as sp
from safe_sympify import safe_sympify, UnsafeMathExpressionError
import math
from math import gcd as _math_gcd

from message_helper import user_message, log_internal
from math_normalize import (
    RESERVED_MATH_WORDS,
    GREEK_VAR_NAMES,
    make_base_locals,
    normalize_unicode_superscripts as _normalize_unicode_superscripts,
    normalize_implicit_functions as _normalize_implicit_functions,
    expand_latex_structures as _expand_latex_structures,
    normalize_abs_bars as _normalize_abs_bars,
    normalize_greek_and_latex_tokens as _normalize_greek_tokens,
    normalize_math_expr as _normalize_math_expr,
    prove_trig_zero as _prove_trig_zero,
    prove_zero_on_connected_interval as _prove_zero_on_connected_interval,
    fast_numerical_refute as _fast_numerical_refute,
    find_clean_counterexample as _find_clean_counterexample,
)

def _finalize(payload: dict) -> dict:
    """Add user_message based on status and log internal details, then strip private fields."""
    if "reason" in payload:
        log_internal(payload["reason"], level="debug")
    if "details" in payload:
        log_internal(payload["details"], level="debug")
    payload["user_message"] = user_message(payload.get("status", "DEFAULT"))
    payload.pop("reason", None)
    payload.pop("details", None)
    payload.pop("error_type", None)
    return payload

import re as _re


def _has_ambiguous_division_binding(raw_s: str) -> bool:
    if not raw_s or not isinstance(raw_s, str):
        return False
    s = raw_s.strip()
    if '\\frac' in s or '\\dfrac' in s or '\\tfrac' in s:
        return False
    cleaned = _re.sub(
        r'\\?(?:arcsinh|arccosh|arctanh|asinh|acosh|atanh|arcsin|arccos|arctan|arcsec|arccsc|arccot|'
        r'sinh|cosh|tanh|sech|csch|coth|sin|cos|tan|sec|csc|cot|asin|acos|atan|asec|acsc|acot|'
        r'log10|log2|log|ln|exp|sqrt|cbrt|Abs|abs|pi|theta|alpha|beta|gamma|delta|phi|varphi|varepsilon|epsilon|omega|lambda|sigma|mu|rho|tau)\b',
        'F',
        s,
        flags=_re.IGNORECASE
    )
    return bool(_re.search(r'(?<![a-zA-Z0-9_])(?:[a-zA-Z0-9.]+\s*/\s*(?:\d+(?:\.\d+)?[a-zA-Z]|[a-zA-Z]{2,}))\b', cleaned))


def _parse_inequality_restrictions(cond_str: str) -> list:
    """Extracts explicit domain restrictions (e.g. x != 2, x != 1, 2, 3, x != pi/2, sin(x) != 0)."""
    found = []
    if not isinstance(cond_str, str) or not cond_str:
        return found

    def _record_lhs_rhs(lhs_v: str, rhs_v: str):
        lhs_v = lhs_v.strip()
        rhs_v = rhs_v.strip().rstrip('.,;:)')
        if not lhs_v or not rhs_v:
            return
        lhs_clean = _re.sub(r'\\(sin|cos|tan|sec|csc|cot)\b', r'\1', lhs_v)
        lhs_clean = _re.sub(r'\b(sin|cos|tan|sec|csc|cot)\s+([a-zA-Z])\b', r'\1(\2)', lhs_clean)
        if '(' not in lhs_clean:
            try:
                num_v = round(float(rhs_v), 10)
                found.append(num_v)
                found.append(f"{lhs_v} != {num_v:g}")
                return
            except Exception:
                pass
        found.append(f"{lhs_clean} != {rhs_v}")
        # Canonical periodic trig restriction helper: never collapse infinite trig pole families
        # (e.g. sin(x)=0 -> x != n*pi) into finite principal-period decimal floats like [0, 3.1415926536].
        def _extract_periodic_trig_restrictions(trig_expr, target_s, out_set):
            expr_simp = sp.simplify(trig_expr)
            if isinstance(expr_simp, sp.Mul):
                any_trig = False
                for fac in sp.Mul.make_args(expr_simp):
                    if _extract_periodic_trig_restrictions(fac, target_s, out_set):
                        any_trig = True
                return any_trig
            if isinstance(expr_simp, sp.Pow):
                return _extract_periodic_trig_restrictions(expr_simp.base, target_s, out_set)
            if isinstance(expr_simp, (sp.csc, sp.cot)):
                return _extract_periodic_trig_restrictions(sp.sin(expr_simp.args[0]), target_s, out_set)
            if isinstance(expr_simp, (sp.sec, sp.tan)):
                return _extract_periodic_trig_restrictions(sp.cos(expr_simp.args[0]), target_s, out_set)
            if isinstance(expr_simp, sp.sin):
                arg = sp.simplify(expr_simp.args[0])
                out_set.add(f"sin({arg}) != 0")
                if target_s is not None and arg == target_s:
                    out_set.add(f"{target_s} != n*pi, n \u2208 Z")
                elif target_s is not None and target_s in arg.free_symbols:
                    try:
                        poly = sp.Poly(arg, target_s)
                        if poly.degree() == 1:
                            a_coef, b_coef = poly.all_coeffs()
                            n_sym = sp.Symbol('n')
                            fam = sp.simplify((n_sym * sp.pi - b_coef) / a_coef)
                            out_set.add(f"{target_s} != {fam}, n \u2208 Z")
                        else:
                            out_set.add(f"{arg} != n*pi, n \u2208 Z")
                    except Exception:
                        out_set.add(f"{arg} != n*pi, n \u2208 Z")
                return True
            if isinstance(expr_simp, sp.cos):
                arg = sp.simplify(expr_simp.args[0])
                out_set.add(f"cos({arg}) != 0")
                if target_s is not None and arg == target_s:
                    out_set.add(f"{target_s} != pi/2 + n*pi, n \u2208 Z")
                elif target_s is not None and target_s in arg.free_symbols:
                    try:
                        poly = sp.Poly(arg, target_s)
                        if poly.degree() == 1:
                            a_coef, b_coef = poly.all_coeffs()
                            n_sym = sp.Symbol('n')
                            fam = sp.simplify((sp.pi / 2 + n_sym * sp.pi - b_coef) / a_coef)
                            out_set.add(f"{target_s} != {fam}, n \u2208 Z")
                        else:
                            out_set.add(f"{arg} != pi/2 + n*pi, n \u2208 Z")
                    except Exception:
                        out_set.add(f"{arg} != pi/2 + n*pi, n \u2208 Z")
                return True
            return False

        # Resolve function constraints (e.g. sin(x) != 0, cos(x) != 1, x != n*pi, x != 2k\pi) or symbolic constants
        try:
            rhs_expanded = _expand_latex_structures(_normalize_greek_tokens(rhs_v))
            rhs_clean = _re.sub(r'\\pi\b', 'pi', rhs_expanded).replace('π', 'pi')
            lhs_fn_norm = _normalize_math_expr(lhs_clean, use_real_domain=True)
            rhs_fn_norm = _re.sub(r'\\(sin|cos|tan|sec|csc|cot)\b', r'\1', rhs_clean, flags=_re.IGNORECASE)
            rhs_fn_norm = _re.sub(r'(\d)\s*([nk])\s*(?=\*?\s*pi\b)', r'\1*\2', rhs_fn_norm)
            rhs_fn_norm = _re.sub(r'([0-9nk)])\s*(pi\b)', r'\1*\2', rhs_fn_norm)
            rhs_fn_norm = _re.sub(r'\b(pi)\s*([nk]\b)', r'\1*\2', rhs_fn_norm)
            local_env = make_base_locals()
            if '(' not in lhs_fn_norm:
                if _re.search(r'(?:^|[^a-zA-Z])[nk]\s*\*?\s*pi\b|\bpi\s*\*?\s*[nk]\b', rhs_fn_norm):
                    found.append(f"{lhs_fn_norm} != {rhs_fn_norm}")
                    if _re.search(r'pi\s*\)*\s*/\s*\(*\s*2', rhs_fn_norm):
                        if not _re.search(r'(?:^|[^0-9a-zA-Z])2\s*\*?\s*[nk]\s*\*?\s*pi\b', rhs_fn_norm):
                            found.append(f"cos({lhs_fn_norm}) != 0")
                            found.append(f"{lhs_fn_norm} != pi/2 + n*pi, n \u2208 Z")
                            # If rhs is k*pi/2 or n*pi/2 (multiples of pi/2 with no '+' offset), it excludes BOTH n*pi and pi/2 + n*pi
                            if '+' not in rhs_fn_norm and '-' not in rhs_fn_norm:
                                found.append(f"sin({lhs_fn_norm}) != 0")
                                found.append(f"sin(2*{lhs_fn_norm}) != 0")
                                found.append(f"{lhs_fn_norm} != n*pi, n \u2208 Z")
                                found.append(f"{lhs_fn_norm} != pi*n/2, n \u2208 Z")
                        else:
                            found.append(f"1 - sin({lhs_fn_norm}) != 0")
                            found.append(f"sin({lhs_fn_norm}) - 1 != 0")
                            found.append(f"sin({lhs_fn_norm}) != 1")
                    elif _re.search(r'(?:^|[^0-9a-zA-Z])2\s*\*?\s*[nk]\s*\*?\s*pi\b', rhs_fn_norm):
                        found.append(f"1 - cos({lhs_fn_norm}) != 0")
                        found.append(f"cos({lhs_fn_norm}) - 1 != 0")
                        found.append(f"cos({lhs_fn_norm}) != 1")
                    else:
                        found.append(f"sin({lhs_fn_norm}) != 0")
                        found.append(f"{lhs_fn_norm} != n*pi, n \u2208 Z")
                else:
                    rhs_sym_parsed = safe_sympify(_normalize_math_expr(rhs_fn_norm), locals=local_env)
                    rhs_val = complex(sp.N(rhs_sym_parsed))
                    if abs(rhs_val.imag) < 1e-12:
                        if rhs_sym_parsed.is_Rational or abs(rhs_val.real - round(rhs_val.real)) < 1e-12:
                            found.append(round(rhs_val.real, 10))
                        else:
                            found.append(f"{lhs_fn_norm} != {sp.simplify(rhs_sym_parsed)}")
                    else:
                        found.append(f"{lhs_fn_norm} != {sp.simplify(rhs_sym_parsed)}")
            else:
                x_sym = sp.Symbol("x", real=True)
                local_env["x"] = x_sym
                for g_nm in GREEK_VAR_NAMES:
                    local_env[g_nm] = sp.Symbol(g_nm, real=True)
                lhs_sym = safe_sympify(lhs_fn_norm, locals=local_env)
                rhs_sym = safe_sympify(_normalize_math_expr(rhs_fn_norm), locals=local_env)
                free = sorted(lhs_sym.free_symbols | rhs_sym.free_symbols, key=str)
                target = free[0] if free else x_sym
                tmp_set = set()
                if rhs_sym == 0 and _extract_periodic_trig_restrictions(lhs_sym, target, tmp_set):
                    found.extend(sorted(tmp_set))
                elif (lhs_sym - rhs_sym).has(sp.sin, sp.cos, sp.tan, sp.sec, sp.csc, sp.cot):
                    diff_lr = sp.simplify(lhs_sym - rhs_sym)
                    diff_rl = sp.simplify(rhs_sym - lhs_sym)
                    found.append(f"{diff_lr} != 0")
                    found.append(f"{diff_rl} != 0")
                    if rhs_sym != 0:
                        found.append(f"{sp.simplify(lhs_sym)} != {sp.simplify(rhs_sym)}")
                else:
                    for z in sp.solve(lhs_sym - rhs_sym, target):
                        val_c = complex(z.evalf())
                        if abs(val_c.imag) < 1e-12 and (z.is_Rational or abs(val_c.real - round(val_c.real)) < 1e-12):
                            found.append(round(val_c.real, 10))
                        else:
                            found.append(f"{target} != {sp.simplify(z)}")
        except Exception:
            pass

    # Normalize unparenthesized trig functions and shared/product trig non-zero exclusions first
    cond_str = _normalize_greek_tokens(cond_str)
    cond_str = _re.sub(r'\\(sin|cos|tan|sec|csc|cot)\b', r'\1', cond_str, flags=_re.IGNORECASE)
    cond_str = _re.sub(r'\b(sin|cos|tan|sec|csc|cot)\s+(theta|alpha|beta|phi|[a-zA-Z])\b', r'\1(\2)', cond_str, flags=_re.IGNORECASE)
    cond_str = _re.sub(
        r'\b((?:sin|cos|tan|sec|csc|cot)\([^()]+\))\s*(?:,|\band\b|\\cdot|\*|\s)\s*((?:sin|cos|tan|sec|csc|cot)\([^()]+\))\s*(!=|\\neq|≠|<>)\s*0\b',
        r'\1 != 0 and \2 != 0',
        cond_str,
        flags=_re.IGNORECASE
    )

    # 1. Standard inequality forms, including comma-separated lists like "x != 1, 2, 3"
    # and LaTeX trig denominators/exclusions like "\cos(x) \neq 1 and \sin(x) \neq 1" or "1 - \cos(x) \neq 0"
    ineq_re = _re.compile(
        r'((?:1\s*-\s*)?(?:\\?(?:sin|cos|tan|sec|csc|cot)\s*\([^()]+\)|[a-zA-Z_][a-zA-Z0-9_]*(?:\([^()]+\))?)(?:\s*-\s*1)?)\s*'
        r'(?:!=|\\neq|≠|<>)\s*'
        r'([-+]?(?:\d+\s*\*?\s*)?(?:\\?pi|[a-zA-Z0-9_./*\\^{}\s+\-]+?)(?:\s*(?:,|\band\b)\s*(?![a-zA-Z_\\][a-zA-Z0-9_()\\]*\s*(?:!=|\\neq|≠|<>))[-+]?(?:\\?pi|[a-zA-Z0-9_./*\\^{}]+))*)?(?=\s*(?:[,;.)\]]|$|\band\b|\bor\b))'
    )
    for pair in ineq_re.finditer(cond_str):
        lhs_v = pair.group(1).strip()
        rhs_items = _re.split(r'\s*(?:,|\band\b)\s*', pair.group(2).strip())
        for item in rhs_items:
            if item.strip():
                _record_lhs_rhs(lhs_v, item)

    # 2. Set-exclusion forms like "x \notin {1, 2, 3}" or "x not in {1, 2}"
    notin_re = _re.compile(r'([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:\\notin|\\not\\in|not\s+in)\s*\\?\{([^}]+)\\?\}', _re.IGNORECASE)
    for m_set in notin_re.finditer(cond_str):
        lhs_v = m_set.group(1).strip()
        for item in m_set.group(2).split(','):
            if item.strip():
                _record_lhs_rhs(lhs_v, item)

    # 3. Absolute-value interval forms like "|x| <= 1", "|x| < 1"
    norm_cond_ord = (
        cond_str.replace('\\ge', '>=').replace('\\geq', '>=')
        .replace('\\le', '<=').replace('\\leq', '<=')
        .replace('\\gt', '>').replace('\\lt', '<')
        .replace('≥', '>=').replace('≤', '<=')
    )
    for m_abs in _re.finditer(r'(?:\|\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\||Abs\(\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\))\s*(<=|<)\s*([-+]?[a-zA-Z0-9_./*\\^{}]+)', norm_cond_ord):
        v_a = (m_abs.group(1) or m_abs.group(2)).strip()
        op_a = m_abs.group(3)
        b_a = m_abs.group(4).strip().rstrip('.,;:)')
        if v_a and b_a:
            lo_op = '>=' if op_a == '<=' else '>'
            found.append(f"{v_a} {lo_op} -{b_a}")
            found.append(f"{v_a} {op_a} {b_a}")

    # 4. Chained inequalities like "-1 <= x <= 1", "-pi/2 <= x <= pi/2", "0 <= x < 2*pi"
    chain_re = _re.compile(
        r'([-+]?(?:\\?(?:d|t)?frac\{[^{}]+\}\{[^{}]+\}|[a-zA-Z0-9_./*]+))\s*(<=|<|>=|>)\s*'
        r'([a-zA-Z_][a-zA-Z0-9_]*)\s*(<=|<|>=|>)\s*'
        r'([-+]?(?:\\?(?:d|t)?frac\{[^{}]+\}\{[^{}]+\}|[a-zA-Z0-9_./*]+))'
    )
    flip_chain = {'<=': '>=', '<': '>', '>=': '<=', '>': '<'}
    for m_ch in chain_re.finditer(norm_cond_ord):
        b_lo = m_ch.group(1).strip()
        op1 = m_ch.group(2)
        v_c = m_ch.group(3).strip()
        op2 = m_ch.group(4)
        b_hi = m_ch.group(5).strip().rstrip('.,;:)')
        found.append(f"{v_c} {flip_chain[op1]} {b_lo}")
        found.append(f"{v_c} {op2} {b_hi}")

    # 5. Standard single ordering inequalities: "x > 0", "x >= 0", "x <= 1", "x < pi/2"
    ord_re = _re.compile(
        r'([a-zA-Z0-9_()+\-*/\s]+?)\s*(>=|<=|>|<)\s*([-+]?(?:\\?(?:d|t)?frac\{[^{}]+\}\{[^{}]+\}|[a-zA-Z0-9_()+\-*/.]+))'
    )
    for m_ord in ord_re.finditer(norm_cond_ord):
        lhs_v = m_ord.group(1).strip()
        op_v = m_ord.group(2)
        rhs_v = m_ord.group(3).strip().rstrip('.,;:)')
        if lhs_v and rhs_v and not _re.search(r'[<>]', lhs_v):
            found.append(f"{lhs_v} {op_v} {rhs_v}")

    return found


def _split_inline_restrictions(raw_s: str):
    if not raw_s or not isinstance(raw_s, str):
        return "", []
    s = raw_s.strip()
    found = []
    m = _re.search(r'(?:[,;]\s*|\s+)(?:for|where|when|if|assuming|provided(?:\s+that)?)\s+(.+)$', s, flags=_re.IGNORECASE)
    if m:
        cond_str = m.group(1).strip()
        s = s[:m.start()].strip()
        found.extend(_parse_inequality_restrictions(cond_str))
    return s, found


def verify_algebra(claim: dict) -> dict:
    """
    Verifies algebraic equations, solution candidates, lost roots, and extraneous roots.
    """
    eq_str = claim.get("equation")
    variable_str = claim.get("variable", "x")
    has_proposed_field = ("proposed_solutions" in claim) or ("proposed_solution" in claim)
    raw_proposed = claim.get("proposed_solutions") if "proposed_solutions" in claim else claim.get("proposed_solution")
    proposed_solutions = [] if raw_proposed is None else raw_proposed

    if isinstance(proposed_solutions, (int, float, str)):
        proposed_solutions = [proposed_solutions]

    if not eq_str:
        return {"verified": False, "status": "UNKNOWN", "reason": "Missing equation"}

    variable_str = _normalize_greek_tokens(str(variable_str or "x")).strip() or "x"
    try:
        eq_str = _normalize_math_expr(str(eq_str), use_real_domain=True)
    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}

    try:
        var = sp.Symbol(variable_str)
        alg_locals = {**make_base_locals(), variable_str: var}
        if "=" in eq_str:
            lhs_str, rhs_str = eq_str.split("=", 1)
            lhs = safe_sympify(lhs_str.strip(), locals=alg_locals)
            rhs = safe_sympify(rhs_str.strip(), locals=alg_locals)
            equation = sp.Eq(lhs, rhs)
        else:
            lhs_str = eq_str
            rhs_str = "0"
            lhs = safe_sympify(eq_str, locals=alg_locals)
            rhs = sp.Integer(0)
            equation = sp.Eq(lhs, rhs)

        # Honest failure classification: if the equation still contains symbols other than the
        # solve variable (unparsed function names, parameters), substitution cannot decide the
        # claim. Report UNKNOWN instead of mislabelling a correct root as EXTRANEOUS_ROOT.
        unresolved = {str(s) for s in equation.free_symbols if s != var}
        has_proposed = has_proposed_field and bool(proposed_solutions)
        if unresolved and has_proposed:
            return {
                "verified": False,
                "status": "UNKNOWN",
                "reason": f"Equation contains unresolved symbols {sorted(unresolved)}; root check is undecidable."
            }

        # Parse optional bounded real interval from userPrompt
        # (e.g. "on [0, 2\pi)", "for x \in [0, 2\pi]", "for 0 <= x < 2pi", "0 \le x < 360°")
        def _parse_prompt_interval(prompt_text: str):
            if not prompt_text or not isinstance(prompt_text, str):
                return None
            p_clean = (
                str(prompt_text)
                .replace(r'\left', '').replace(r'\right', '')
                .replace(r'\(', ' ').replace(r'\)', ' ')
                .replace(r'\[', ' ').replace(r'\]', ' ')
                .replace('$', ' ')
                .replace(r'\leq', '<=').replace(r'\le', '<=').replace('≤', '<=')
                .replace(r'\geq', '>=').replace(r'\ge', '>=').replace('≥', '>=')
                .replace(r'\lt', '<').replace(r'\gt', '>')
            )
            def _parse_endpoint(raw_ep: str):
                s_ep = raw_ep.strip()
                is_deg = bool(_re.search(r'°|\^\\circ|\^\{\\circ\}|\\circ|\bdeg(?:rees?)?\b', s_ep, _re.IGNORECASE))
                s_ep = _re.sub(r'°|\^\\circ|\^\{\\circ\}|\\circ|\bdeg(?:rees?)?\b', '', s_ep, flags=_re.IGNORECASE).strip()
                norm_ep = _normalize_math_expr(s_ep, use_real_domain=True)
                ep_sym = safe_sympify(norm_ep, locals=make_base_locals())
                if is_deg:
                    ep_sym = sp.simplify(ep_sym * sp.pi / 180)
                return ep_sym

            m_int = _re.search(
                r'(?:\bon\b|\bin\b|\\in\b|∈)\s*([\(\[])\s*([^,\)\]]+)\s*,\s*([^,\)\]]+)\s*([\)\]])',
                p_clean,
                flags=_re.IGNORECASE
            )
            if m_int:
                left_br, raw_a, raw_b, right_br = m_int.group(1), m_int.group(2).strip(), m_int.group(3).strip(), m_int.group(4)
                try:
                    a_sym = _parse_endpoint(raw_a)
                    b_sym = _parse_endpoint(raw_b)
                    a_f = float(sp.N(a_sym, 20))
                    b_f = float(sp.N(b_sym, 20))
                    if math.isfinite(a_f) and math.isfinite(b_f) and a_f < b_f:
                        return sp.Interval(a_sym, b_sym, left_open=(left_br == '('), right_open=(right_br == ')'))
                except Exception:
                    pass

            m_ineq_iv = _re.search(
                r'([-+]?(?:\\?(?:d|t)?frac\{[^{}]+\}\{[^{}]+\}|[0-9a-zA-Z_\\/*^°{}\s.\-]+?))\s*(<=|<)\s*'
                + _re.escape(variable_str)
                + r'\s*(<=|<)\s*([-+]?(?:\\?(?:d|t)?frac\{[^{}]+\}\{[^{}]+\}|[0-9a-zA-Z_\\/*^°{}\s.\-]+?))(?=[,;.)\]]|$|\s+(?:and|or|where|for|in)\b)',
                p_clean,
                flags=_re.IGNORECASE
            )
            if m_ineq_iv:
                try:
                    a_sym = _parse_endpoint(m_ineq_iv.group(1))
                    op_l = m_ineq_iv.group(2)
                    op_r = m_ineq_iv.group(3)
                    b_sym = _parse_endpoint(m_ineq_iv.group(4))
                    a_f = float(sp.N(a_sym, 20))
                    b_f = float(sp.N(b_sym, 20))
                    if math.isfinite(a_f) and math.isfinite(b_f) and a_f < b_f:
                        return sp.Interval(a_sym, b_sym, left_open=(op_l == '<'), right_open=(op_r == '<'))
                except Exception:
                    pass
            return None

        bounded_interval = _parse_prompt_interval(claim.get("userPrompt") or "")

        # Domain restriction check: parse raw expression with evaluate=False
        # to preserve denominators, trig poles (tan/sec/cot/csc), log arguments, and even-root radicands.
        domain_excluded_vals = set()
        raw_pole_exprs = []
        raw_log_args = []
        raw_sqrt_args = []
        for raw_side in [lhs_str.strip(), rhs_str.strip()]:
            try:
                raw_expr = safe_sympify(raw_side, locals=alg_locals, evaluate=False)
                for atom in sp.preorder_traversal(raw_expr):
                    if isinstance(atom, sp.Pow) and atom.exp.is_negative:
                        denom_base = atom.base
                        if var in denom_base.free_symbols:
                            raw_pole_exprs.append(denom_base)
                            try:
                                zeros = sp.solve(denom_base, var)
                                for z in zeros:
                                    try:
                                        domain_excluded_vals.add(float(z.evalf()))
                                    except (TypeError, ValueError):
                                        pass
                            except Exception:
                                pass
                    elif isinstance(atom, (sp.tan, sp.sec)) and atom.args and var in atom.args[0].free_symbols:
                        raw_pole_exprs.append(sp.cos(atom.args[0]))
                    elif isinstance(atom, (sp.cot, sp.csc)) and atom.args and var in atom.args[0].free_symbols:
                        raw_pole_exprs.append(sp.sin(atom.args[0]))
                    elif isinstance(atom, sp.log) and len(atom.args) == 1 and var in atom.args[0].free_symbols:
                        raw_log_args.append(atom.args[0])
                    elif isinstance(atom, sp.Pow) and isinstance(atom.exp, sp.Rational) and atom.exp.q % 2 == 0 and var in atom.base.free_symbols:
                        raw_sqrt_args.append(atom.base)
            except Exception:
                pass

        def _hits_raw_pole(pt_sym) -> bool:
            for p_expr in raw_pole_exprs:
                try:
                    pv = p_expr.subs(var, pt_sym)
                    if pv in (sp.zoo, sp.nan, sp.oo, -sp.oo):
                        return True
                    pc = complex(sp.N(pv, 25))
                    if not (math.isfinite(pc.real) and math.isfinite(pc.imag)) or abs(pc) < 1e-9:
                        return True
                except Exception:
                    return True
            return False

        def _is_valid_real_solution(sol_sym, iv_override=None):
            """Filters candidate symbolic root against original denominator/trig poles, real log/sqrt domains, interval, and original equation."""
            active_iv = iv_override if iv_override is not None else bounded_interval
            try:
                c_val = complex(sp.N(sol_sym, 25))
                if not (math.isfinite(c_val.real) and math.isfinite(c_val.imag)) or abs(c_val.imag) > 1e-10:
                    return None
                rv = c_val.real
                if any(abs(rv - excl) < 1e-9 for excl in domain_excluded_vals):
                    return None
                if _hits_raw_pole(sol_sym):
                    return None
                if active_iv is not None:
                    a_f = float(sp.N(active_iv.start, 25))
                    b_f = float(sp.N(active_iv.end, 25))
                    if active_iv.left_open:
                        if rv <= a_f + 1e-9:
                            return None
                    else:
                        if rv < a_f - 1e-9:
                            return None
                    if active_iv.right_open:
                        if rv >= b_f - 1e-9:
                            return None
                    else:
                        if rv > b_f + 1e-9:
                            return None
                for la in raw_log_args:
                    lv = complex(sp.N(la.subs(var, sol_sym), 20))
                    if abs(lv.imag) > 1e-9 or lv.real <= 1e-12:
                        return None
                for sa in raw_sqrt_args:
                    sv = complex(sp.N(sa.subs(var, sol_sym), 20))
                    if abs(sv.imag) > 1e-9 or sv.real < -1e-9:
                        return None
                lv_eq = lhs.subs(var, sol_sym)
                rv_eq = rhs.subs(var, sol_sym)
                if lv_eq in (sp.zoo, sp.nan, sp.oo, -sp.oo) or rv_eq in (sp.zoo, sp.nan, sp.oo, -sp.oo):
                    return None
                diff_chk = complex(sp.N(lv_eq - rv_eq, 25))
                if not (math.isfinite(diff_chk.real) and math.isfinite(diff_chk.imag)) or abs(diff_chk) > 1e-6:
                    return None
                return rv
            except Exception:
                return None

        def _solve_trig_in_interval(target_iv):
            """
            Workaround for SymPy 1.14.0 bug where solveset(eq, x, Interval) drops roots or returns EmptySet
            (e.g. 2*cos(x)^2 - cos(x) - 2 = 0 and 2*cos(x)^2 + cos(x) - 1 = 0 on [0, 2*pi)).
            Always solves over S.Reals first and intersects with target_iv!
            """
            found_set = None
            for eq_cand in (equation, sp.Eq(sp.expand_trig(expr_diff), 0)):
                try:
                    real_ss = sp.solveset(eq_cand, var, domain=sp.S.Reals)
                    if real_ss is sp.EmptySet:
                        found_set = sp.EmptySet
                        break
                    if not isinstance(real_ss, sp.ConditionSet):
                        inter = target_iv.intersect(real_ss)
                        if isinstance(inter, sp.FiniteSet) or inter is sp.EmptySet:
                            found_set = inter
                            break
                except Exception:
                    continue
            if found_set is None:
                try:
                    direct_ss = sp.solveset(equation, var, domain=target_iv)
                    if isinstance(direct_ss, sp.FiniteSet) or direct_ss is sp.EmptySet:
                        found_set = direct_ss
                except Exception:
                    found_set = None
            return found_set

        # Solve symbolically (with real_roots support for casus irreducibilis polynomials AND exact trig intersection!)
        expr_diff = lhs - rhs
        has_trig = expr_diff.has(sp.sin, sp.cos, sp.tan, sp.csc, sp.sec, sp.cot)
        true_solutions = []
        true_sol_vals = []
        solved_bounded_trig = False

        def _append_valid_solution(sol_sym):
            rv = _is_valid_real_solution(sol_sym)
            if rv is not None and not any(abs(rv - prev) < 1e-9 for prev in true_sol_vals):
                true_solutions.append(sp.simplify(sol_sym))
                true_sol_vals.append(rv)

        if has_trig and bounded_interval is not None:
            try:
                trig_set = _solve_trig_in_interval(bounded_interval)
                if isinstance(trig_set, sp.FiniteSet) or trig_set is sp.EmptySet:
                    solved_bounded_trig = True
                    if isinstance(trig_set, sp.FiniteSet):
                        for s_item in trig_set:
                            _append_valid_solution(s_item)
                    paired = sorted(zip(true_sol_vals, true_solutions), key=lambda p: p[0])
                    true_sol_vals = [p[0] for p in paired]
                    true_solutions = [p[1] for p in paired]
            except Exception:
                solved_bounded_trig = False

        solved_trig_empty = False
        if has_trig and bounded_interval is None and (bool(claim.get("claims_no_solution")) or not has_proposed):
            try:
                trig_real_set = sp.solveset(equation, var, domain=sp.S.Reals)
                if trig_real_set is sp.EmptySet or (isinstance(trig_real_set, sp.FiniteSet) and len(trig_real_set) == 0):
                    solved_trig_empty = True
                else:
                    # Also check one fundamental period [0, L_per) against raw poles/domain restrictions
                    # (e.g. sin(2x)/sin(x) = 2 simplifies to 2*cos(x) = 2 -> x = 2k*pi, ALL of which hit pole sin(x) = 0!)
                    denoms_empty = [1]
                    for fn_node in expr_diff.atoms(sp.sin, sp.cos, sp.tan, sp.sec, sp.csc, sp.cot):
                        try:
                            p_arg = sp.Poly(fn_node.args[0], var)
                            if p_arg.degree() == 1:
                                c_x = sp.nsimplify(p_arg.all_coeffs()[0], rational=True)
                                if isinstance(c_x, sp.Rational) and c_x != 0:
                                    denoms_empty.append(int(c_x.q))
                        except Exception:
                            pass
                    lcm_e = 1
                    for d_i in denoms_empty:
                        lcm_e = (lcm_e * d_i) // _math_gcd(lcm_e, d_i)
                    per_iv = sp.Interval(0, sp.Integer(2 * lcm_e) * sp.pi, left_open=False, right_open=True)
                    per_set = _solve_trig_in_interval(per_iv)
                    if per_set is sp.EmptySet:
                        solved_trig_empty = True
                    elif isinstance(per_set, sp.FiniteSet):
                        surviving = [s_it for s_it in per_set if _is_valid_real_solution(s_it, iv_override=per_iv) is not None]
                        if len(surviving) == 0:
                            solved_trig_empty = True
            except Exception:
                solved_trig_empty = False

        poly_obj = None
        if not has_trig:
            try:
                numer_expr, _ = sp.together(expr_diff).as_numer_denom()
                poly_obj = sp.Poly(numer_expr, var)
            except Exception:
                poly_obj = None

        if poly_obj is not None and poly_obj.degree() >= 1 and poly_obj.is_univariate:
            try:
                real_roots = sp.real_roots(poly_obj)
                for r in real_roots:
                    _append_valid_solution(r)
            except Exception:
                true_solutions = []
                true_sol_vals = []

        if not true_solutions and not has_trig:
            raw_candidates = []
            try:
                raw_candidates = sp.solve(equation, var)
            except Exception:
                raw_candidates = []

            if not raw_candidates and str(claim.get("domain_mode", "real")).lower() != "complex" and not (
                has_proposed and any(isinstance(p, str) and p.strip().lower() in ("i", "-i") for p in proposed_solutions)
            ):
                try:
                    real_var = sp.Symbol(variable_str, real=True)
                    real_eq = equation.subs(var, real_var)
                    real_set = sp.solveset(real_eq, real_var, domain=bounded_interval or sp.S.Reals)
                    if isinstance(real_set, sp.FiniteSet):
                        raw_candidates = list(real_set)
                except Exception:
                    pass

            for s in raw_candidates:
                _append_valid_solution(s)

        def _stated_half_ulp(prop_item) -> float:
            if isinstance(prop_item, str):
                s_item = prop_item.strip()
                m_dec = _re.match(r"^[+-]?\d+(?:\.(\d+))?(?:[eE]([+-]?\d+))?$", s_item)
                if m_dec:
                    frac = m_dec.group(1) or ""
                    exp_str = m_dec.group(2)
                    dec_places = len(frac) - (int(exp_str) if exp_str else 0)
                    # Require at least 2 decimal places before granting rounding ULP slack ("1.0" must not tolerate ±0.05!)
                    if dec_places >= 2:
                        return min(5e-3, 0.5 * (10.0 ** (-dec_places)))
                    return 1e-6
                return 1e-9
            return 1e-6

        # Helper: expand \pm / ± / +- branches and strip trailing "k \in Z" quantifiers
        def _expand_proposed_items(raw_list):
            expanded = []
            for item in raw_list:
                if not isinstance(item, str):
                    expanded.append(item)
                    continue
                s_clean = item.strip()
                # Strip trailing integer-parameter quantifiers like ", k \in \mathbb{Z}", "for integer k", "(k ∈ Z)"
                s_clean = _re.sub(
                    r'(?:[,;]|\bfor\b|\bwhere\b|\()?\s*[knmj]\s*(?:\\in|∈)\s*(?:\\mathbb\{Z\}|\\mathbb\s+Z|ℤ|Z)\b\s*\)?',
                    '',
                    s_clean,
                    flags=_re.IGNORECASE
                )
                s_clean = _re.sub(r'(?:[,;]|\bfor\b|\bwhere\b)\s*(?:any\s+)?integer\s+[knmj]\b', '', s_clean, flags=_re.IGNORECASE)
                s_clean = _re.sub(r'^\s*' + _re.escape(variable_str) + r'\s*=\s*', '', s_clean).strip().rstrip(',;.')
                if not s_clean:
                    continue
                # Expand \pm, ±, or "+-" into explicit + and - branches
                if _re.search(r'\\pm|±|\+-', s_clean):
                    b_plus = _re.sub(r'\\pm|±|\+-', '+', s_clean)
                    b_minus = _re.sub(r'\\pm|±|\+-', '-', s_clean)
                    expanded.append(b_plus.strip())
                    expanded.append(b_minus.strip())
                else:
                    expanded.append(s_clean)
            return expanded

        expanded_proposed = _expand_proposed_items(proposed_solutions)

        # Periodic Solution Family Verification (e.g. x = pi/2 + pi*k, x = ±arccos((1-sqrt(17))/4) + 2*pi*k)
        period_param_candidates = [p for p in ("k", "n", "m", "j") if p != variable_str]
        periodic_families = []
        non_periodic_items = []
        periodic_parse_errors = []
        is_periodic_claim = bool(claim.get("is_periodic"))

        if has_trig and expanded_proposed:
            p_locals_base = make_base_locals()
            p_syms_map = {p: sp.Symbol(p, integer=True) for p in period_param_candidates}
            p_locals_full = {**p_locals_base, **p_syms_map}
            for item in expanded_proposed:
                if not isinstance(item, str):
                    non_periodic_items.append(item)
                    continue
                try:
                    norm_item = _normalize_math_expr(item, use_real_domain=True)
                    sym_item = safe_sympify(norm_item, locals=p_locals_full)
                    used_params = [p_syms_map[p] for p in period_param_candidates if p_syms_map[p] in sym_item.free_symbols]
                    if len(used_params) == 1:
                        p_sym = used_params[0]
                        if sym_item.free_symbols == {p_sym}:
                            step_expr = sp.simplify(sp.diff(sym_item, p_sym))
                            if step_expr.free_symbols:
                                periodic_parse_errors.append(item)
                                continue
                            step_f = complex(sp.N(step_expr, 25))
                            if not (math.isfinite(step_f.real) and abs(step_f.imag) < 1e-12 and abs(step_f.real) > 1e-12):
                                periodic_parse_errors.append(item)
                                continue
                            base_expr = sp.simplify(sym_item.subs(p_sym, 0))
                            if step_f.real < 0:
                                step_expr = -step_expr
                            periodic_families.append((item, base_expr, step_expr, p_sym))
                            continue
                    non_periodic_items.append(item)
                except Exception:
                    non_periodic_items.append(item)

        if periodic_families or periodic_parse_errors:
            if periodic_parse_errors:
                return {
                    "verified": False,
                    "status": "EXTRANEOUS_ROOT",
                    "error_type": "EXTRANEOUS_ROOT",
                    "extraneous_roots": periodic_parse_errors,
                    "details": f"Malformed periodic solution family {periodic_parse_errors} for equation {eq_str}"
                }
            # Compute equation fundamental period L_eq from rational linear trig frequencies
            eq_denoms = [1]
            for fn_node in expr_diff.atoms(sp.sin, sp.cos, sp.tan, sp.sec, sp.csc, sp.cot):
                try:
                    p_arg = sp.Poly(fn_node.args[0], var)
                    if p_arg.degree() == 1:
                        c_x = sp.nsimplify(p_arg.all_coeffs()[0], rational=True)
                        if isinstance(c_x, sp.Rational) and c_x != 0:
                            eq_denoms.append(int(c_x.q))
                except Exception:
                    pass
            lcm_d = 1
            for d_i in eq_denoms:
                lcm_d = (lcm_d * d_i) // _math_gcd(lcm_d, d_i)
            L_eq = sp.Integer(2 * lcm_d) * sp.pi

            # Check commensurability of each proposed family period T with L_eq and find common period L_common
            fam_ratios = []
            extraneous_periodic = []
            for raw_fam, base_e, step_e, p_sym in periodic_families:
                try:
                    # Direct soundness check at p = -1, 0, 1, 2 (catches incommensurable or wrong-period families immediately)
                    fam_ok = True
                    for k_test in (-1, 0, 1, 2):
                        pt_k = base_e + k_test * step_e
                        if _hits_raw_pole(pt_k):
                            fam_ok = False
                            break
                        lv_k = lhs.subs(var, pt_k)
                        rv_k = rhs.subs(var, pt_k)
                        if lv_k in (sp.zoo, sp.nan, sp.oo, -sp.oo) or rv_k in (sp.zoo, sp.nan, sp.oo, -sp.oo):
                            fam_ok = False
                            break
                        dc_k = complex(sp.N(lv_k - rv_k, 25))
                        if not (math.isfinite(dc_k.real) and math.isfinite(dc_k.imag)) or abs(dc_k) > 1e-6:
                            fam_ok = False
                            break
                    if not fam_ok:
                        extraneous_periodic.append(raw_fam)
                        continue
                    ratio_T = sp.simplify(step_e / L_eq)
                    if not ratio_T.is_Rational or ratio_T <= 0:
                        # Fallback symbolic check with integer p_sym
                        if not _prove_trig_zero(expr_diff.subs(var, base_e + p_sym * step_e)):
                            extraneous_periodic.append(raw_fam)
                            continue
                        fam_ratios.append((raw_fam, base_e, step_e, None))
                    else:
                        fam_ratios.append((raw_fam, base_e, step_e, ratio_T))
                except Exception:
                    extraneous_periodic.append(raw_fam)

            if extraneous_periodic:
                return {
                    "verified": False,
                    "status": "EXTRANEOUS_ROOT",
                    "error_type": "EXTRANEOUS_ROOT",
                    "extraneous_roots": extraneous_periodic,
                    "details": f"Periodic solution family {extraneous_periodic} does not satisfy original equation {eq_str} (or hits a domain pole)."
                }

            # Compute common period L_common = L_eq * lcm(numerators of step_e / L_eq)
            if all(r_t is not None for _, _, _, r_t in fam_ratios):
                mult_L = 1
                for _, _, _, r_t in fam_ratios:
                    mult_L = (mult_L * int(r_t.p)) // _math_gcd(mult_L, int(r_t.p))
                L_common = sp.Integer(mult_L) * L_eq
                L_f = float(sp.N(L_common, 25))
                period_iv = sp.Interval(0, L_common, left_open=False, right_open=True)

                # Expand all proposed families into finite residues on [0, L_common)
                prop_residues = []
                for raw_fam, base_e, step_e, _ in fam_ratios:
                    step_f = float(sp.N(step_e, 25))
                    base_f = float(sp.N(base_e, 25))
                    count_r = max(1, int(round(L_f / step_f)))
                    for r_idx in range(count_r):
                        raw_pt = base_e + r_idx * step_e
                        val_mod = float(sp.N(raw_pt, 25)) % L_f
                        if abs(val_mod - L_f) < 1e-9:
                            val_mod = 0.0
                        if _hits_raw_pole(raw_pt) or _is_valid_real_solution(raw_pt, iv_override=sp.S.Reals) is None:
                            extraneous_periodic.append(raw_fam)
                            break
                        if not any(abs(val_mod - prev) < 1e-7 or abs(abs(val_mod - prev) - L_f) < 1e-7 for prev in prop_residues):
                            prop_residues.append(val_mod)
                # Also validate any accompanying non-periodic concrete items
                for np_item in non_periodic_items:
                    try:
                        np_sym = safe_sympify(_normalize_math_expr(str(np_item), use_real_domain=True), locals=alg_locals)
                        rv_np = _is_valid_real_solution(np_sym, iv_override=sp.S.Reals)
                        if rv_np is None:
                            extraneous_periodic.append(np_item)
                        else:
                            val_mod = rv_np % L_f
                            if not any(abs(val_mod - prev) < 1e-7 for prev in prop_residues):
                                prop_residues.append(val_mod)
                    except Exception:
                        extraneous_periodic.append(np_item)

                if extraneous_periodic:
                    return {
                        "verified": False,
                        "status": "EXTRANEOUS_ROOT",
                        "error_type": "EXTRANEOUS_ROOT",
                        "extraneous_roots": extraneous_periodic,
                        "details": f"Proposed periodic family {extraneous_periodic} contains invalid/pole values for {eq_str}."
                    }

                # Completeness check over [0, L_common)
                true_period_set = _solve_trig_in_interval(period_iv)
                true_period_vals = []
                true_period_syms = []
                if isinstance(true_period_set, sp.FiniteSet):
                    for s_p in true_period_set:
                        rv_p = _is_valid_real_solution(s_p, iv_override=period_iv)
                        if rv_p is not None and not any(abs(rv_p - prev) < 1e-7 for prev in true_period_vals):
                            true_period_vals.append(rv_p)
                            true_period_syms.append(sp.simplify(s_p))

                missing_branches = []
                for tv, ts in zip(true_period_vals, true_period_syms):
                    if not any(abs(tv - pv) < 1e-5 or abs(abs(tv - pv) - L_f) < 1e-5 for pv in prop_residues):
                        missing_branches.append((tv, ts))

                if missing_branches:
                    return {
                        "verified": False,
                        "status": "LOST_ROOT",
                        "error_type": "LOST_ROOT",
                        "lost_roots": [str(ts) for _, ts in missing_branches],
                        "proposed_solutions": proposed_solutions,
                        "true_solutions": [str(s) for s in true_period_syms],
                        "true_solutions_latex": [sp.latex(s) for s in true_period_syms],
                        "details": f"Periodic solution set is incomplete on [0, {L_common}); missing branch root(s) {[str(ts) for _, ts in missing_branches]}."
                    }

                return {
                    "verified": True,
                    "status": "VERIFIED",
                    "periodic": True,
                    "solutions": [str(s) for s in true_period_syms],
                    "true_solutions": [str(s) for s in true_period_syms],
                    "no_solution": False,
                    "details": f"Periodic trigonometric solution family verified for {eq_str} over fundamental period [0, {L_common})."
                }

        # 1. Extraneous / inaccurate root check by direct substitution into original equation
        extraneous_found = []
        proposed_entries = []
        d_expr = None
        try:
            d_expr = sp.diff(expr_diff, var)
        except Exception:
            d_expr = None

        for prop in expanded_proposed:
            try:
                # Support general complex roots like i, -i, -2 + 3i, -2 - 3i, 3i
                if isinstance(prop, str) and variable_str.lower() != 'i' and _re.search(r'(?<![a-zA-Z])i(?![a-zA-Z])', prop.strip()):
                    comp_norm = prop.strip()
                    comp_norm = _re.sub(r'(\d)\s*i\b', r'\1*I', comp_norm)
                    comp_norm = _re.sub(r'(?<![a-zA-Z])i(?![a-zA-Z])', 'I', comp_norm)
                    val_sym = safe_sympify(comp_norm, locals={"I": sp.I, "pi": sp.pi, "sqrt": sp.sqrt})
                    lhs_val = lhs.subs(var, val_sym)
                    rhs_val = rhs.subs(var, val_sym)
                    if (lhs_val == sp.zoo or lhs_val == sp.nan or lhs_val == sp.oo or lhs_val == -sp.oo or
                        rhs_val == sp.zoo or rhs_val == sp.nan or rhs_val == sp.oo or rhs_val == -sp.oo):
                        extraneous_found.append(prop)
                        continue
                    diff_c = complex(sp.N(lhs_val - rhs_val, 25))
                    if not (math.isfinite(diff_c.real) and math.isfinite(diff_c.imag)) or abs(diff_c) > 1e-7:
                        extraneous_found.append(prop)
                    continue

                if isinstance(prop, str):
                    s_prop = prop.strip()
                    if _re.match(r"^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$", s_prop):
                        val_sym = sp.Float(s_prop, 30)
                        val = float(s_prop)
                    else:
                        norm_prop = _normalize_math_expr(s_prop, use_real_domain=True)
                        val_sym = safe_sympify(norm_prop, locals=make_base_locals())
                        c_val = complex(sp.N(val_sym, 25))
                        if not (math.isfinite(c_val.real) and math.isfinite(c_val.imag)) or abs(c_val.imag) > 1e-11:
                            extraneous_found.append(prop)
                            continue
                        val = c_val.real
                else:
                    val = float(prop)
                    val_sym = sp.Float(val, 30)

                if not math.isfinite(val):
                    extraneous_found.append(prop)
                    continue

                half_ulp = _stated_half_ulp(prop)

                # Domain restriction: reject values that zero a denominator or trig pole (tan/sec/cot/csc),
                # violate real log/sqrt domains, or fall outside an explicitly requested bounded interval.
                if any(abs(val - excl) < 1e-9 for excl in domain_excluded_vals) or _hits_raw_pole(val_sym):
                    extraneous_found.append(val)
                    continue
                if bounded_interval is not None:
                    a_f = float(sp.N(bounded_interval.start, 25))
                    b_f = float(sp.N(bounded_interval.end, 25))
                    out_of_bounds = (val <= a_f + 1e-9 if bounded_interval.left_open else val < a_f - 1e-9) or \
                                    (val >= b_f - 1e-9 if bounded_interval.right_open else val > b_f + 1e-9)
                    if out_of_bounds:
                        extraneous_found.append(val)
                        continue
                domain_violated = False
                for la in raw_log_args:
                    try:
                        lv_c = complex(sp.N(la.subs(var, val_sym), 20))
                        if abs(lv_c.imag) > 1e-9 or lv_c.real <= 1e-12:
                            domain_violated = True
                            break
                    except Exception:
                        domain_violated = True
                        break
                if not domain_violated:
                    for sa in raw_sqrt_args:
                        try:
                            sv_c = complex(sp.N(sa.subs(var, val_sym), 20))
                            if abs(sv_c.imag) > 1e-9 or sv_c.real < -1e-9:
                                domain_violated = True
                                break
                        except Exception:
                            domain_violated = True
                            break
                if domain_violated:
                    extraneous_found.append(val)
                    continue
                lhs_val = lhs.subs(var, val_sym)
                rhs_val = rhs.subs(var, val_sym)
                # Check if substitution produces undefined/infinite values
                if (lhs_val == sp.zoo or lhs_val == sp.nan or lhs_val == sp.oo or lhs_val == -sp.oo or
                    rhs_val == sp.zoo or rhs_val == sp.nan or rhs_val == sp.oo or rhs_val == -sp.oo):
                    extraneous_found.append(val)
                    continue
                diff_c = complex(sp.N(lhs_val - rhs_val, 25))
                if not (math.isfinite(diff_c.real) and math.isfinite(diff_c.imag)) or abs(diff_c.imag) > 1e-9:
                    extraneous_found.append(val)
                    continue

                residual = abs(diff_c.real)
                d_val = 1.0
                if d_expr is not None:
                    try:
                        dc = complex(sp.N(d_expr.subs(var, val_sym), 25))
                        if math.isfinite(dc.real) and math.isfinite(dc.imag):
                            d_val = abs(dc.real)
                    except Exception:
                        d_val = 1.0

                scale = 1.0
                try:
                    lc = complex(sp.N(lhs_val, 25))
                    rc = complex(sp.N(rhs_val, 25))
                    if math.isfinite(lc.real) and math.isfinite(rc.real):
                        scale = max(1.0, abs(lc.real), abs(rc.real))
                except Exception:
                    scale = 1.0

                tol = max(1e-7, half_ulp * max(1e-12, d_val) + 1e-9 * scale)
                if residual > tol:
                    extraneous_found.append(val)
                    continue

                # Belt-and-suspenders: only reject via min_dist when direct substitution didn't already confirm exact root (< 1e-10)
                if true_sol_vals and residual > 1e-10:
                    min_dist = min(abs(val - r) for r in true_sol_vals)
                    dist_tol = max(1e-6, half_ulp + 1e-9)
                    if min_dist > dist_tol:
                        extraneous_found.append(val)
                        continue

                proposed_entries.append((val, half_ulp))
            except Exception:
                extraneous_found.append(float(prop) if isinstance(prop, (int, float)) else prop)

        if extraneous_found:
            return {
                "verified": False,
                "status": "EXTRANEOUS_ROOT",
                "error_type": "EXTRANEOUS_ROOT",
                "extraneous_roots": extraneous_found,
                "true_solutions": [str(s) for s in true_solutions],
                "true_solutions_latex": [sp.latex(s) for s in true_solutions],
                "no_solution": len(true_solutions) == 0 and (not has_trig or solved_bounded_trig or solved_trig_empty),
                "details": f"Proposed value(s) {extraneous_found} do not satisfy original equation {eq_str}"
            }

        # 2. Lost root check (empty proposed_solutions on solvable equations must NEVER return VERIFIED!)
        if has_proposed_field and len(proposed_solutions) == 0:
            if true_sol_vals:
                return {
                    "verified": False,
                    "status": "LOST_ROOT",
                    "error_type": "LOST_ROOT",
                    "lost_roots": [f"{r:g}" for r in true_sol_vals],
                    "proposed_solutions": [],
                    "true_solutions": [str(s) for s in true_solutions],
                    "true_solutions_latex": [sp.latex(s) for s in true_solutions],
                    "all_valid_solutions": [str(s) for s in true_solutions],
                    "details": f"No solutions proposed, but equation {eq_str} has valid solution(s) {true_solutions}."
                }
            if has_trig and not solved_bounded_trig and not solved_trig_empty:
                try:
                    trig_set = _solve_trig_in_interval(bounded_interval) if bounded_interval is not None else sp.solveset(equation, var, domain=sp.S.Reals)
                    if trig_set is not sp.EmptySet and not (isinstance(trig_set, sp.FiniteSet) and len(trig_set) == 0):
                        return {
                            "verified": False,
                            "status": "LOST_ROOT",
                            "error_type": "LOST_ROOT",
                            "proposed_solutions": [],
                            "details": f"No solutions proposed, but trigonometric equation {eq_str} has real solutions."
                        }
                except Exception:
                    return {
                        "verified": False,
                        "status": "UNKNOWN",
                        "reason": f"Cannot verify empty solution list for trigonometric equation {eq_str}."
                    }

        if proposed_solutions and true_sol_vals and (not has_trig or solved_bounded_trig):
            lost_roots = []
            for t in true_sol_vals:
                if not any(abs(t - p_val) <= max(1e-4, p_ulp + 1e-9) for p_val, p_ulp in proposed_entries):
                    lost_roots.append(t)
            
            if lost_roots:
                return {
                    "verified": False,
                    "status": "LOST_ROOT",
                    "error_type": "LOST_ROOT",
                    "lost_roots": [f"{r:g}" for r in lost_roots],
                    "proposed_solutions": proposed_solutions,
                    "true_solutions": [str(s) for s in true_solutions],
                    "true_solutions_latex": [sp.latex(s) for s in true_solutions],
                    "all_valid_solutions": [str(s) for s in true_solutions],
                    "details": f"Algebra step lost valid root(s): {lost_roots}. Complete solution set is {true_solutions}."
                }

        # 3. Valid solution verification
        return {
            "verified": True,
            "status": "VERIFIED",
            "solutions": [str(s) for s in true_solutions],
            "true_solutions": [str(s) for s in true_solutions],
            "no_solution": len(true_solutions) == 0 and (not has_trig or solved_bounded_trig or solved_trig_empty),
            "details": f"Equation {eq_str} correctly solved for {variable_str} = {true_solutions}"
        }

    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}

def verify_symbolic_equivalence(claim: dict) -> dict:
    r"""
    Verifies symbolic algebraic and trigonometric identity equivalence using SymPy simplification.
    Enforces:
    - Balanced-brace LaTeX normalization (\frac{x^{2}-4}{x-2}, \sqrt{x^{2}+1}, nested |...|)
    - Ambiguous division binding rejection (1/2x, a/bc, x/2y)
    - Explicit real-domain policy by default (supporting |x| = sqrt(x^2) while rejecting sqrt(x^2) = x)
    - Numeric AND symbolic denominator restriction tracking ((x^2-a^2)/(x-a) vs x+a)
    - Conditional equivalence recognition when domain exclusions are explicitly stated (for x != 2)
    """
    expr1_raw = claim.get("expr1") or claim.get("expression_1")
    expr2_raw = claim.get("expr2") or claim.get("expression_2")
    primary_var_name = claim.get("variable", "x")

    if not expr1_raw or not expr2_raw:
        return {"verified": False, "status": "UNKNOWN", "reason": "Missing expressions for equivalence check"}

    expr1_str, inline_restr_1 = _split_inline_restrictions(str(expr1_raw))
    expr2_str, inline_restr_2 = _split_inline_restrictions(str(expr2_raw))

    if _has_ambiguous_division_binding(expr1_str) or _has_ambiguous_division_binding(expr2_str):
        return {
            "verified": False,
            "status": "AMBIGUOUS_NOTATION",
            "error_type": "AMBIGUOUS_DIVISION_BINDING",
            "reason": f"Ambiguous fraction division binding in '{expr1_str}' vs '{expr2_str}' (e.g. 1/2x or a/bc). Explicit parentheses are required.",
            "details": f"Cannot certify symbolic equivalence due to ambiguous division binding in '{expr1_str}' or '{expr2_str}'."
        }

    stated_restrictions = set(inline_restr_1) | set(inline_restr_2)
    extra_condSources = [
        claim.get("condition", ""),
        claim.get("assumptions", ""),
        claim.get("raw_match", ""),
        claim.get("userPrompt", "")
    ]
    for src in extra_condSources:
        if isinstance(src, list):
            src = " ".join(str(x) for x in src)
        if isinstance(src, str) and src:
            for item in _parse_inequality_restrictions(src):
                stated_restrictions.add(item)

    for struct_key in ("domain_restrictions", "restrictions", "excluded_values"):
        struct_val = claim.get(struct_key)
        if isinstance(struct_val, (list, tuple, set)):
            for item in struct_val:
                if isinstance(item, (int, float)):
                    num_v = round(float(item), 10)
                    stated_restrictions.add(num_v)
                    stated_restrictions.add(f"{primary_var_name} != {num_v:g}")
                elif isinstance(item, str) and item.strip():
                    parsed = _parse_inequality_restrictions(item)
                    if parsed:
                        stated_restrictions.update(parsed)
                    else:
                        s_item = item.strip()
                        try:
                            num_v = round(float(s_item), 10)
                            stated_restrictions.add(num_v)
                            stated_restrictions.add(f"{primary_var_name} != {num_v:g}")
                        except Exception:
                            stated_restrictions.add(f"{primary_var_name} != {s_item}")
        elif isinstance(struct_val, str) and struct_val.strip():
            for item in _parse_inequality_restrictions(struct_val):
                stated_restrictions.add(item)

    domain_mode = str(claim.get("domain_mode", "real")).lower()
    use_real_domain = domain_mode != "complex" and not bool(_re.search(r'\bcomplex\b', str(claim.get("userPrompt", "")), _re.IGNORECASE))
    domain_policy = "real" if use_real_domain else "complex"

    try:
        def _norm(s):
            return _normalize_math_expr(str(s), use_real_domain=use_real_domain)

        norm1 = _norm(expr1_str)
        norm2 = _norm(expr2_str)

        # If multi-letter token like 'bc' appears inside explicit parens/numerator alongside single-letter 'b' or 'c', split into b*c
        single_letter_tokens = set(_re.findall(r'\b([a-zA-Z])\b', _re.sub(r'\b\d+(?:\.\d+)?[eE][+-]?\d+\b', '', norm1 + ' ' + norm2)))
        RESERVED_WORDS = RESERVED_MATH_WORDS | GREEK_VAR_NAMES
        def _split_juxtaposed_vars(expr_norm: str) -> str:
            def _repl(m):
                word = m.group(0)
                if word in RESERVED_WORDS or len(word) <= 1:
                    return word
                if all(ch.isalpha() for ch in word) and (any(ch in single_letter_tokens for ch in word) or (len(word) == 2 and word.isupper())):
                    return "*".join(list(word))
                return word
            return _re.sub(r'\b[a-zA-Z]{2,}\b', _repl, expr_norm)

        norm1 = _split_juxtaposed_vars(norm1)
        norm2 = _split_juxtaposed_vars(norm2)

        # Collect non-contradictory sign assumptions and shifted linear/symbolic domain bounds (e.g. h > 0, x > 3, -pi/2 <= x <= pi/2, |x| <= 1)
        sign_assumptions = {}
        var_bounds = {}  # var -> {"lo": (Expr, strict) | None, "hi": (Expr, strict) | None, "bad": bool}
        sign_sources = [str(sr) for sr in stated_restrictions if isinstance(sr, str)]
        cond_val = claim.get("condition", "")
        if isinstance(cond_val, str) and cond_val.strip():
            sign_sources.append(cond_val)

        def _parse_bound_expr(raw_b_str):
            s_b = str(raw_b_str).strip()
            try:
                return sp.Rational(s_b)
            except Exception:
                pass
            try:
                norm_b = _normalize_math_expr(s_b, use_real_domain=True)
                sym_b = safe_sympify(norm_b, locals=make_base_locals())
                if not sym_b.free_symbols:
                    fv = complex(sp.N(sym_b, 20))
                    if math.isfinite(fv.real) and abs(fv.imag) < 1e-12:
                        return sp.simplify(sym_b)
            except Exception:
                pass
            return None

        def _record_bound(v_name, op, raw_num_str):
            if v_name in RESERVED_MATH_WORDS:
                return
            num_val = _parse_bound_expr(raw_num_str)
            if num_val is None:
                return
            entry = var_bounds.setdefault(v_name, {"lo": None, "hi": None, "bad": False})
            strict = op in ('>', '<')
            try:
                nv_f = float(sp.N(num_val, 25))
            except Exception:
                return
            if op in ('>', '>='):
                cur = entry["lo"]
                cur_f = float(sp.N(cur[0], 25)) if cur is not None else None
                if cur is None or nv_f > cur_f + 1e-15 or (abs(nv_f - cur_f) <= 1e-15 and strict and not cur[1]):
                    entry["lo"] = (num_val, strict)
            elif op in ('<', '<='):
                cur = entry["hi"]
                cur_f = float(sp.N(cur[0], 25)) if cur is not None else None
                if cur is None or nv_f < cur_f - 1e-15 or (abs(nv_f - cur_f) <= 1e-15 and strict and not cur[1]):
                    entry["hi"] = (num_val, strict)

        bound_tok_pat = r'[-+]?(?:\\?(?:d|t)?frac\{[^{}]+\}\{[^{}]+\}|(?:\d+(?:\.\d+)?\s*\*?\s*)?(?:\\?pi|π)(?:\s*/\s*\d+)?|\d+(?:\.\d+)?(?:\s*/\s*\d+)?)'
        for src in sign_sources:
            norm_src = (
                src.replace('\\geq', '>=').replace('\\ge', '>=')
                .replace('\\leq', '<=').replace('\\le', '<=')
                .replace('\\gt', '>').replace('\\lt', '<')
                .replace('≥', '>=').replace('≤', '<=')
            )
            # Expand comma-separated shared sign bounds like "a, b >= 0" -> "a >= 0, b >= 0"
            norm_src = _re.sub(
                r'(?<![a-zA-Z0-9_])([a-zA-Z])\s*,\s*([a-zA-Z])\s*(>=|<=|>|<)\s*0(?![0-9.])',
                r'\1 \3 0, \2 \3 0',
                norm_src
            )
            flip_op = {'>': '<', '>=': '<=', '<': '>', '<=': '>='}
            for m_sign in _re.finditer(r'(?<![a-zA-Z0-9_])(-\s*)?([a-zA-Z_][a-zA-Z0-9_]*)\s*(>=|<=|>|<)\s*0(?![0-9.])', norm_src):
                neg_prefix, v_name, op = m_sign.group(1), m_sign.group(2), m_sign.group(3)
                eff_op = flip_op[op] if neg_prefix else op
                sign_assumptions.setdefault(v_name, set()).add(eff_op)
            for m_b1 in _re.finditer(r'(?<![a-zA-Z0-9_.])(-\s*)?([a-zA-Z_][a-zA-Z0-9_]*)\s*(>=|<=|>|<)\s*(' + bound_tok_pat + r')(?![a-zA-Z0-9_.])', norm_src):
                neg_prefix, v_name, op, rhs_num = m_b1.group(1), m_b1.group(2), m_b1.group(3), m_b1.group(4)
                if neg_prefix:
                    eff_op = flip_op[op]
                    parsed_r = _parse_bound_expr(rhs_num)
                    _record_bound(v_name, eff_op, str(-parsed_r) if parsed_r is not None else rhs_num)
                else:
                    _record_bound(v_name, op, rhs_num)
            for m_b2 in _re.finditer(r'(?<![a-zA-Z0-9_.])(' + bound_tok_pat + r')\s*(>=|<=|>|<)\s*(-\s*)?([a-zA-Z_][a-zA-Z0-9_]*)(?![a-zA-Z0-9_.])', norm_src):
                lhs_num, op, neg_prefix, v_name = m_b2.group(1), m_b2.group(2), m_b2.group(3), m_b2.group(4)
                if neg_prefix:
                    parsed_l = _parse_bound_expr(lhs_num)
                    _record_bound(v_name, op, str(-parsed_l) if parsed_l is not None else lhs_num)
                else:
                    _record_bound(v_name, flip_op[op], lhs_num)

        for v_name, b_entry in var_bounds.items():
            lo_b, hi_b = b_entry["lo"], b_entry["hi"]
            if lo_b is not None and hi_b is not None:
                lo_f_chk = float(sp.N(lo_b[0], 25))
                hi_f_chk = float(sp.N(hi_b[0], 25))
                if lo_f_chk > hi_f_chk + 1e-15 or abs(lo_f_chk - hi_f_chk) <= 1e-15:
                    b_entry["bad"] = True
            # Propagate strictly positive / negative constants into sign_assumptions too
            if not b_entry["bad"]:
                if lo_b is not None:
                    lo_f_chk = float(sp.N(lo_b[0], 25))
                    if lo_f_chk > 1e-15 or (abs(lo_f_chk) <= 1e-15 and lo_b[1]):
                        sign_assumptions.setdefault(v_name, set()).add('>')
                    elif abs(lo_f_chk) <= 1e-15 and not lo_b[1]:
                        sign_assumptions.setdefault(v_name, set()).add('>=')
                if hi_b is not None:
                    hi_f_chk = float(sp.N(hi_b[0], 25))
                    if hi_f_chk < -1e-15 or (abs(hi_f_chk) <= 1e-15 and hi_b[1]):
                        sign_assumptions.setdefault(v_name, set()).add('<')
                    elif abs(hi_f_chk) <= 1e-15 and not hi_b[1]:
                        sign_assumptions.setdefault(v_name, set()).add('<=')

        # Build symbol table with real=True by default (unless complex domain); strip scientific numbers before scanning identifiers
        ident_src = _re.sub(r'\b\d+(?:\.\d+)?[eE][+-]?\d+\b', '', norm1 + ' ' + norm2)
        all_identifiers = set(_re.findall(r'\b([a-zA-Z_][a-zA-Z0-9_]*)\b', ident_src)) - RESERVED_MATH_WORDS
        local_syms = make_base_locals()
        signed_local_syms = dict(local_syms)
        has_sign_assumptions = False
        has_shifted_bounds = False
        shifted_subs = {}
        strict_nonzero_vars = set()
        for ident in all_identifiers:
            if ident == 'I':
                local_syms[ident] = sp.I
                signed_local_syms[ident] = sp.I
            elif use_real_domain:
                local_syms[ident] = sp.Symbol(ident, real=True)
                ops = sign_assumptions.get(ident, set())
                has_pos = '>' in ops or '>=' in ops
                has_neg = '<' in ops or '<=' in ops
                if '>' in ops and not has_neg:
                    signed_local_syms[ident] = sp.Symbol(ident, positive=True)
                    strict_nonzero_vars.add(ident)
                    has_sign_assumptions = True
                elif '<' in ops and not has_pos:
                    signed_local_syms[ident] = sp.Symbol(ident, negative=True)
                    strict_nonzero_vars.add(ident)
                    has_sign_assumptions = True
                elif '>=' in ops and not has_neg:
                    signed_local_syms[ident] = sp.Symbol(ident, nonnegative=True)
                    has_sign_assumptions = True
                elif '<=' in ops and not has_pos:
                    signed_local_syms[ident] = sp.Symbol(ident, nonpositive=True)
                    has_sign_assumptions = True
                else:
                    signed_local_syms[ident] = local_syms[ident]
                b_entry = var_bounds.get(ident)
                if b_entry and not b_entry["bad"]:
                    lo_b, hi_b = b_entry["lo"], b_entry["hi"]
                    if lo_b is not None and hi_b is not None:
                        u_kw = {"positive": True} if (lo_b[1] and hi_b[1]) else {"nonnegative": True}
                        u_sym = sp.Symbol(f"_pythos_shift_{ident}", **u_kw)
                        if not lo_b[1] and hi_b[1]:
                            shifted_subs[signed_local_syms[ident]] = (lo_b[0] + hi_b[0] * u_sym) / (1 + u_sym)
                        elif lo_b[1] and not hi_b[1]:
                            shifted_subs[signed_local_syms[ident]] = (hi_b[0] + lo_b[0] * u_sym) / (1 + u_sym)
                        else:
                            # (lo, hi) or [lo, hi]: positive u maps strictly inside (lo, hi)
                            shifted_subs[signed_local_syms[ident]] = (lo_b[0] + hi_b[0] * u_sym) / (1 + u_sym)
                        has_shifted_bounds = True
                    elif lo_b is not None and (lo_b[0] != 0 or not has_sign_assumptions):
                        u_kw = {"positive": True} if lo_b[1] else {"nonnegative": True}
                        u_sym = sp.Symbol(f"_pythos_shift_{ident}", **u_kw)
                        shifted_subs[signed_local_syms[ident]] = lo_b[0] + u_sym
                        has_shifted_bounds = True
                    elif hi_b is not None and (hi_b[0] != 0 or not has_sign_assumptions):
                        u_kw = {"positive": True} if hi_b[1] else {"nonnegative": True}
                        u_sym = sp.Symbol(f"_pythos_shift_{ident}", **u_kw)
                        shifted_subs[signed_local_syms[ident]] = hi_b[0] - u_sym
                        has_shifted_bounds = True
            else:
                local_syms[ident] = sp.Symbol(ident)
                signed_local_syms[ident] = local_syms[ident]

        def _apply_real_negative_odd_roots(sym_expr):
            if not use_real_domain:
                return sym_expr
            return sym_expr.replace(
                lambda n: isinstance(n, sp.Pow) and n.base.is_number and n.base.is_negative and isinstance(n.exp, sp.Rational) and n.exp.q % 2 == 1,
                lambda n: (sp.real_root(n.base, n.exp.q)) ** n.exp.p
            )

        e1 = _apply_real_negative_odd_roots(safe_sympify(norm1, locals=local_syms))
        e2 = _apply_real_negative_odd_roots(safe_sympify(norm2, locals=local_syms))

        primary_sym = local_syms.get(primary_var_name)
        if primary_sym is None and all_identifiers:
            primary_sym = local_syms[sorted(all_identifiers)[0]]

        # Check domain restrictions from denominators and reciprocal/quotient trig functions separately for expr1 and expr2
        def _extract_denom_restrictions(norm_s):
            restr = set()
            try:
                raw_expr = safe_sympify(norm_s, locals=local_syms, evaluate=False)
                denom_bases = []
                for atom in sp.preorder_traversal(raw_expr):
                    if isinstance(atom, sp.Pow) and (atom.exp.is_negative or (atom.exp.is_Number and float(atom.exp) < 0)):
                        denom_bases.append(atom.base)
                    elif isinstance(atom, (sp.csc, sp.cot)):
                        denom_bases.append(sp.sin(atom.args[0]))
                    elif isinstance(atom, (sp.sec, sp.tan)):
                        denom_bases.append(sp.cos(atom.args[0]))

                for denom_raw in denom_bases:
                    # Factor product denominators uniformly so (A/x)*(B/(sqrt(1+3x)+1)) and (A*B)/(x*(sqrt(1+3x)+1))
                    # produce identical restriction sets without spurious mismatches.
                    denom_factors = []
                    for df in sp.Mul.make_args(denom_raw):
                        df_base = df.base if (isinstance(df, sp.Pow) and df.exp.is_positive) else df
                        if df_base.free_symbols:
                            denom_factors.append(df_base)
                    if not denom_factors:
                        continue
                    for denom_base in denom_factors:
                        free_syms = sorted(denom_base.free_symbols, key=lambda s: (0 if s == primary_sym else 1, str(s)))
                        if not free_syms:
                            continue
                        target_sym = free_syms[0]

                        # Preserve general periodic families for trigonometric denominators
                        if denom_base.has(sp.sin, sp.cos, sp.tan, sp.cot, sp.sec, sp.csc):
                            handled_periodic = False
                            for factor_node in sp.Mul.make_args(sp.factor(denom_base)):
                                f_base = factor_node.base if isinstance(factor_node, sp.Pow) else factor_node
                                arg_src = None
                                if isinstance(f_base, (sp.csc, sp.cot)):
                                    f_base = sp.sin(f_base.args[0])
                                elif isinstance(f_base, (sp.sec, sp.tan)):
                                    f_base = sp.cos(f_base.args[0])
                                if isinstance(f_base, sp.sin):
                                    arg_src = f_base.args[0]
                                    restr.add(f"sin({sp.simplify(arg_src)}) != 0")
                                    if arg_src == target_sym:
                                        restr.add(f"{target_sym} != n*pi, n \u2208 Z")
                                    elif target_sym in arg_src.free_symbols:
                                        try:
                                            poly = sp.Poly(arg_src, target_sym)
                                            if poly.degree() == 1:
                                                a_c, b_c = poly.all_coeffs()
                                                n_sym = sp.Symbol('n')
                                                fam = sp.simplify((n_sym * sp.pi - b_c) / a_c)
                                                restr.add(f"{target_sym} != {fam}, n \u2208 Z")
                                            else:
                                                restr.add(f"{sp.simplify(arg_src)} != n*pi, n \u2208 Z")
                                        except Exception:
                                            restr.add(f"{sp.simplify(arg_src)} != n*pi, n \u2208 Z")
                                    handled_periodic = True
                                elif isinstance(f_base, sp.cos):
                                    arg_src = f_base.args[0]
                                    restr.add(f"cos({sp.simplify(arg_src)}) != 0")
                                    if arg_src == target_sym:
                                        restr.add(f"{target_sym} != pi/2 + n*pi, n \u2208 Z")
                                    elif target_sym in arg_src.free_symbols:
                                        try:
                                            poly = sp.Poly(arg_src, target_sym)
                                            if poly.degree() == 1:
                                                a_c, b_c = poly.all_coeffs()
                                                n_sym = sp.Symbol('n')
                                                fam = sp.simplify((sp.pi / 2 + n_sym * sp.pi - b_c) / a_c)
                                                restr.add(f"{target_sym} != {fam}, n \u2208 Z")
                                            else:
                                                restr.add(f"{sp.simplify(arg_src)} != pi/2 + n*pi, n \u2208 Z")
                                        except Exception:
                                            restr.add(f"{sp.simplify(arg_src)} != pi/2 + n*pi, n \u2208 Z")
                                    handled_periodic = True
                                elif f_base.has(target_sym):
                                    f_simp = sp.simplify(f_base)
                                    # Skip trig denominators with NO real zeros (e.g. 1 + tan(x)^2, 2 + sin(x), cos(x)^(-2))
                                    no_real_z = False
                                    if use_real_domain and f_simp.free_symbols == {target_sym}:
                                        try:
                                            if f_simp.is_positive is True or f_simp.is_negative is True:
                                                no_real_z = True
                                            elif isinstance(f_simp, sp.Pow) and f_simp.exp.is_negative:
                                                no_real_z = True
                                            else:
                                                # Rewrite in sin/cos numerator to avoid tan/sec poles masquerading as zeros
                                                f_num, _ = sp.fraction(sp.together(f_simp.rewrite(sp.sin, sp.cos)))
                                                if sp.solveset(sp.Eq(f_num, 0), target_sym, domain=sp.S.Reals) is sp.EmptySet:
                                                    no_real_z = True
                                        except Exception:
                                            pass
                                    if not no_real_z:
                                        restr.add(f"{f_simp} != 0")
                                    handled_periodic = True
                            if handled_periodic:
                                continue

                        zeros = sp.solve(denom_base, target_sym)
                        is_multivar = len(all_identifiers) > 1
                        if not zeros:
                            denom_simp = sp.simplify(denom_base)
                            if denom_simp.free_symbols:
                                # Over the real domain, if a univariate denominator has NO real zeros
                                # (e.g. sqrt(3*x + 1) + 1 >= 1 > 0, or x^2 + 1 >= 1 > 0), never emit a phantom != 0 pole!
                                has_no_real_zeros = False
                                if use_real_domain:
                                    if denom_simp.is_positive is True or denom_simp.is_negative is True:
                                        has_no_real_zeros = True
                                    elif len(denom_simp.free_symbols) == 1:
                                        try:
                                            real_zero_set = sp.solveset(sp.Eq(denom_simp, 0), target_sym, domain=sp.S.Reals)
                                            if real_zero_set is sp.EmptySet:
                                                has_no_real_zeros = True
                                        except Exception:
                                            pass
                                if not has_no_real_zeros:
                                    restr.add(f"{denom_simp} != 0")
                        for z in zeros:
                            if z.is_number:
                                try:
                                    val_c = complex(z.evalf())
                                    if abs(val_c.imag) < 1e-12:
                                        if z.is_Rational or abs(val_c.real - round(val_c.real)) < 1e-12:
                                            if is_multivar:
                                                val_num = round(val_c.real, 10)
                                                val_str = f"{int(round(val_num))}" if abs(val_num - round(val_num)) < 1e-12 else f"{val_num:g}"
                                                restr.add(f"{target_sym} != {val_str}")
                                            else:
                                                restr.add(round(val_c.real, 10))
                                        else:
                                            restr.add(f"{target_sym} != {sp.simplify(z)}")
                                    elif not use_real_domain:
                                        restr.add(str(sp.simplify(z)))
                                except Exception:
                                    restr.add(f"{target_sym} != {sp.simplify(z)}")
                            else:
                                restr.add(f"{target_sym} != {sp.simplify(z)}")
            except Exception:
                pass
            return restr

        # Extract real-domain inequality constraints from log(arg) [arg > 0], even roots [arg >= 0], and inverse trig/hyperbolic bounds
        def _extract_real_ineq_restrictions(norm_s):
            ineq_restr = set()
            if not use_real_domain:
                return ineq_restr
            try:
                raw_expr = safe_sympify(norm_s, locals=local_syms, evaluate=False)
                for atom in sp.preorder_traversal(raw_expr):
                    if isinstance(atom, sp.log) and len(atom.args) == 1:
                        arg = atom.args[0]
                        if isinstance(arg, sp.Pow) and len(arg.exp.free_symbols) > 0:
                            if arg.base.free_symbols and arg.base.is_positive is not True:
                                base_s = sp.simplify(arg.base)
                                if base_s.free_symbols and base_s.is_positive is not True:
                                    ineq_restr.add(f"{base_s} > 0")
                        elif arg.free_symbols and arg.is_positive is not True:
                            arg_s = sp.simplify(arg)
                            if not arg_s.free_symbols or arg_s.is_positive is True:
                                continue
                            if isinstance(arg_s, sp.Mul):
                                pos_coeff = sp.Integer(1)
                                rem_factors = []
                                for fac in arg_s.args:
                                    if fac.is_number and fac.is_positive:
                                        pos_coeff *= fac
                                    else:
                                        rem_factors.append(fac)
                                if pos_coeff != 1 and rem_factors:
                                    arg_s = sp.Mul(*rem_factors)
                            if arg_s.free_symbols and arg_s.is_positive is not True:
                                ineq_restr.add(f"{arg_s} > 0")
                    elif isinstance(atom, sp.Pow):
                        exp_v = atom.exp
                        if not exp_v.free_symbols:
                            try:
                                exp_v = sp.simplify(exp_v)
                            except Exception:
                                pass
                        is_even_root = (
                            (isinstance(exp_v, sp.Rational) and exp_v.q % 2 == 0)
                            or (exp_v == sp.Rational(1, 2))
                            or (isinstance(exp_v, sp.Float) and abs(float(exp_v) * 4 - round(float(exp_v) * 4)) < 1e-12 and round(float(exp_v) * 4) % 4 in (1, 2, 3))
                        )
                        if is_even_root:
                            arg = atom.base
                            if arg.free_symbols and arg.is_nonnegative is not True and arg.is_positive is not True:
                                if not (isinstance(arg, sp.Pow) and arg.exp.is_Integer and arg.exp % 2 == 0 and arg.base.is_real):
                                    arg_s = sp.simplify(arg)
                                    if not arg_s.free_symbols or arg_s.is_nonnegative is True or arg_s.is_positive is True:
                                        continue
                                    if isinstance(arg_s, sp.Mul):
                                        rem_factors = []
                                        for fac in arg_s.args:
                                            if fac.is_number and fac.is_positive:
                                                continue
                                            if isinstance(fac, sp.Pow) and fac.exp.is_Integer and fac.exp % 2 == 0 and fac.base.is_real:
                                                continue
                                            rem_factors.append(fac)
                                        if not rem_factors:
                                            continue
                                        arg_s = sp.Mul(*rem_factors)
                                    if arg_s.free_symbols and arg_s.is_nonnegative is not True and arg_s.is_positive is not True:
                                        ineq_restr.add(f"{arg_s} >= 0")
                    elif isinstance(atom, (sp.asin, sp.acos)) and len(atom.args) == 1:
                        arg = atom.args[0]
                        if arg.free_symbols:
                            # Skip tautologies like asin(sin(x)) / acos(cos(x)) where |arg| <= 1 for all real x
                            if isinstance(arg, (sp.sin, sp.cos)) or (
                                isinstance(arg, sp.Mul) and len(arg.args) == 2 and arg.args[0] == -1 and isinstance(arg.args[1], (sp.sin, sp.cos))
                            ):
                                continue
                            arg_s = sp.simplify(arg)
                            if arg_s.free_symbols:
                                ineq_restr.add(f"{arg_s} >= -1")
                                ineq_restr.add(f"{arg_s} <= 1")
                    elif isinstance(atom, sp.acosh) and len(atom.args) == 1:
                        arg = atom.args[0]
                        if arg.free_symbols and arg.is_positive is not True:
                            arg_s = sp.simplify(arg)
                            if arg_s.free_symbols and (arg_s - 1).is_nonnegative is not True:
                                ineq_restr.add(f"{arg_s} >= 1")
            except Exception:
                pass
            return ineq_restr

        def _extract_atomic_pole_factors(norm_s):
            """
            Extracts individual denominator & reciprocal-trig pole expressions rewritten in sin/cos
            WITHOUT multiplying factors together (prevents tan(x)*cos(x) pole cancellation and
            SymPy solveset singularity subtraction).
            """
            factors = []
            try:
                raw_expr = safe_sympify(norm_s, locals=local_syms, evaluate=False)
                for atom in sp.preorder_traversal(raw_expr):
                    if isinstance(atom, sp.Pow) and (atom.exp.is_negative or (atom.exp.is_Number and float(atom.exp) < 0)):
                        if atom.base.free_symbols:
                            try:
                                num_b, den_b = sp.fraction(sp.together(atom.base.rewrite(sp.sin, sp.cos)))
                                if num_b.free_symbols:
                                    factors.append(num_b)
                                if den_b != 1 and den_b.free_symbols:
                                    factors.append(den_b)
                            except Exception:
                                factors.append(atom.base)
                    elif isinstance(atom, (sp.csc, sp.cot)):
                        if atom.args[0].free_symbols:
                            factors.append(sp.sin(atom.args[0]))
                    elif isinstance(atom, (sp.sec, sp.tan)):
                        if atom.args[0].free_symbols:
                            factors.append(sp.cos(atom.args[0]))
            except Exception:
                pass
            return factors

        def _compute_common_trig_period(expr_list):
            """Computes fundamental period L = 2*pi*lcm(denom(a_i)) if all expressions are purely rational-linear trig in primary_sym."""
            if not expr_list or primary_sym is None:
                return None
            denoms = []
            any_trig = False
            for expr_node in expr_list:
                if expr_node.free_symbols - {primary_sym}:
                    return None
                if expr_node.has(sp.sin, sp.cos, sp.tan, sp.cot, sp.sec, sp.csc):
                    any_trig = True
                stripped_t = expr_node.replace(
                    lambda a: isinstance(a, (sp.sin, sp.cos, sp.tan, sp.cot, sp.sec, sp.csc)),
                    lambda _: sp.Integer(1)
                )
                if stripped_t.free_symbols:
                    return None
                for fn_node in expr_node.atoms(sp.sin, sp.cos, sp.tan, sp.cot, sp.sec, sp.csc):
                    try:
                        p_arg = sp.Poly(fn_node.args[0], primary_sym)
                        if p_arg.degree() != 1:
                            return None
                        c_x = sp.nsimplify(p_arg.all_coeffs()[0], rational=True)
                        if not (isinstance(c_x, sp.Rational) and c_x != 0):
                            return None
                        denoms.append(int(c_x.q))
                    except Exception:
                        return None
            if not any_trig:
                return None
            lcm_d = 1
            for d_i in denoms:
                lcm_d = (lcm_d * d_i) // _math_gcd(lcm_d, d_i)
            return sp.Integer(2 * lcm_d) * sp.pi

        def _union_pole_zeros_on_domain(factors, domain_set):
            """Computes exact union of real zeros of individual atomic factors intersected with domain_set."""
            acc = sp.EmptySet
            for f_node in factors:
                try:
                    z_real = sp.solveset(sp.Eq(f_node, 0), primary_sym, domain=sp.S.Reals)
                    if isinstance(z_real, sp.ConditionSet):
                        return None
                    z_dom = domain_set.intersect(z_real) if domain_set is not sp.S.Reals else z_real
                    if isinstance(z_dom, sp.ConditionSet):
                        return None
                    acc = acc | z_dom
                except Exception:
                    return None
            return acc

        def _compare_pole_sets():
            """
            Returns (equal_bool, poles_1, poles_2, period_iv_or_Reals) using exact union of atomic pole sets.
            Eliminates pole-cancellation false accepts AND handles half-angle periods (e.g. tan(x/2) vs sin(x)/(1+cos(x))).
            """
            if not use_real_domain or primary_sym is None:
                return False, None, None, None
            f1 = _extract_atomic_pole_factors(norm1)
            f2 = _extract_atomic_pole_factors(norm2)
            if not f1 and not f2:
                return True, sp.EmptySet, sp.EmptySet, sp.S.Reals
            if any(fn.free_symbols - {primary_sym} for fn in f1 + f2):
                return False, None, None, None
            try:
                L_per = _compute_common_trig_period(f1 + f2)
                dom_cmp = sp.Interval(0, L_per, left_open=False, right_open=True) if L_per is not None else sp.S.Reals
                p1 = _union_pole_zeros_on_domain(f1, dom_cmp)
                p2 = _union_pole_zeros_on_domain(f2, dom_cmp)
                if p1 is not None and p2 is not None:
                    return (p1 == p2), p1, p2, dom_cmp
            except Exception:
                pass
            return False, None, None, None

        def _denom_zero_sets_equal():
            eq_b, _, _, _ = _compare_pole_sets()
            return eq_b

        def _solve_ineq_set_real(ineq_set):
            """Resolves a set of inequality strings into a canonical SymPy real Set (handling trig tautologies like sec^2(x)-1 >= 0)."""
            if not use_real_domain or primary_sym is None:
                return None
            if not ineq_set:
                return sp.S.Reals
            dom_acc = sp.S.Reals
            for iq in ineq_set:
                try:
                    m_iq = _re.match(r'^(.+?)\s*(>=|<=|>|<)\s*(.+)$', str(iq).strip())
                    if not m_iq:
                        return None
                    lh_e = safe_sympify(_normalize_math_expr(m_iq.group(1)), locals=local_syms)
                    op_s = m_iq.group(2)
                    rh_e = safe_sympify(_normalize_math_expr(m_iq.group(3)), locals=local_syms)
                    diff_iq = sp.simplify(sp.trigsimp(lh_e - rh_e))
                    if diff_iq.free_symbols - {primary_sym}:
                        return None
                    # Check trig square tautology: e.g. sec(x)^2 - 1 = tan(x)^2 >= 0 everywhere on its domain
                    if op_s == '>=' and diff_iq.has(sp.sin, sp.cos, sp.tan, sp.sec, sp.csc, sp.cot):
                        diff_rew = sp.trigsimp(diff_iq)
                        if isinstance(diff_rew, sp.Pow) and diff_rew.exp.is_Integer and int(diff_rew.exp) % 2 == 0:
                            continue
                        if diff_rew.is_nonnegative is True:
                            continue
                    rel = {'>=': sp.Ge, '<=': sp.Le, '>': sp.Gt, '<': sp.Lt}[op_s](diff_iq, 0)
                    s_iq = sp.solveset(rel, primary_sym, domain=sp.S.Reals)
                    if isinstance(s_iq, sp.ConditionSet):
                        return None
                    dom_acc = dom_acc.intersect(s_iq)
                except Exception:
                    return None
            return dom_acc

        def _ineq_sets_equal():
            if ineq_1 == ineq_2:
                return True
            d1_iq = _solve_ineq_set_real(ineq_1)
            d2_iq = _solve_ineq_set_real(ineq_2)
            if d1_iq is not None and d2_iq is not None:
                return d1_iq == d2_iq
            return False

        restrictions_1 = _extract_denom_restrictions(norm1)
        restrictions_2 = _extract_denom_restrictions(norm2)
        ineq_1 = _extract_real_ineq_restrictions(norm1)
        ineq_2 = _extract_real_ineq_restrictions(norm2)
        domain_restrictions = restrictions_1 | restrictions_2 | ineq_1 | ineq_2
        sorted_restr = sorted(domain_restrictions, key=lambda x: (0 if isinstance(x, (int, float)) else 1, str(x)))

        # Exact Symbolic Bound-Root Substitution Mode (e.g. evaluating candidate roots x_1, x_2 without float rounding)
        symbol_bindings_raw = claim.get("symbol_bindings")
        claim_polarity = str(claim.get("polarity") or "ENDORSED").upper()
        if isinstance(symbol_bindings_raw, dict) and symbol_bindings_raw:
            bound_syms = {}
            for b_name, b_expr_raw in symbol_bindings_raw.items():
                try:
                    b_norm = _split_juxtaposed_vars(_norm(str(b_expr_raw)))
                    b_sym = _apply_real_negative_odd_roots(safe_sympify(b_norm, locals=local_syms))
                    if b_sym is not None:
                        bound_syms[b_name] = b_sym
                except Exception:
                    pass
            active_bindings = {local_syms[k]: v for k, v in bound_syms.items() if k in local_syms and local_syms[k] in (e1.free_symbols | e2.free_symbols)}
            if active_bindings:
                try:
                    bound_domain_violated = False
                    bound_domain_msg = None
                    raw_e1_b = safe_sympify(norm1, locals=local_syms, evaluate=False)
                    raw_e2_b = safe_sympify(norm2, locals=local_syms, evaluate=False)
                    for side_raw in (raw_e1_b, raw_e2_b):
                        for atom in sp.preorder_traversal(side_raw):
                            if isinstance(atom, sp.Pow) and (atom.exp.is_negative or (atom.exp.is_Number and float(atom.exp) < 0)):
                                den_at_pt = sp.simplify(atom.base.subs(active_bindings))
                                if den_at_pt == 0 or sp.ask(sp.Q.zero(den_at_pt)) is True:
                                    bound_domain_violated = True
                                    bound_domain_msg = f"Denominator {atom.base} equals 0 at exact bound value"
                                    break
                            elif isinstance(atom, sp.Pow) and isinstance(atom.exp, sp.Rational) and atom.exp.q % 2 == 0 and use_real_domain:
                                rad_at_pt = sp.simplify(atom.base.subs(active_bindings))
                                if sp.ask(sp.Q.negative(rad_at_pt)) is True or rad_at_pt.is_real is False:
                                    bound_domain_violated = True
                                    bound_domain_msg = f"Even-root radicand {atom.base} is negative at exact bound value"
                                    break
                            elif isinstance(atom, sp.log) and use_real_domain and atom.args:
                                arg_at_pt = sp.simplify(atom.args[0].subs(active_bindings))
                                if sp.ask(sp.Q.nonpositive(arg_at_pt)) is True or arg_at_pt == 0 or arg_at_pt.is_real is False:
                                    bound_domain_violated = True
                                    bound_domain_msg = f"Logarithm argument {atom.args[0]} is <= 0 at exact bound value"
                                    break
                        if bound_domain_violated:
                            break
                    if bound_domain_violated:
                        if claim_polarity == "REJECTED":
                            return {
                                "verified": True,
                                "status": "VERIFIED_REFUTATION",
                                "conditional": True,
                                "domain_assumptions": domain_policy,
                                "domain_restrictions": sorted_restr,
                                "details": f"Verified candidate-root domain exclusion: {bound_domain_msg}."
                            }
                        return {
                            "verified": False,
                            "status": "DOMAIN_ERROR",
                            "error_type": "DOMAIN_VIOLATION",
                            "domain_assumptions": domain_policy,
                            "domain_restrictions": sorted_restr,
                            "details": bound_domain_msg
                        }

                    e1_b = e1.subs(active_bindings)
                    e2_b = e2.subs(active_bindings)
                    b_diff = sp.simplify(sp.trigsimp(e1_b - e2_b))
                    if b_diff != 0:
                        try:
                            b_diff = sp.simplify(sp.sqrtdenest(e1_b) - sp.sqrtdenest(e2_b))
                        except Exception:
                            pass
                    is_exact_zero = (b_diff == 0) or (sp.ask(sp.Q.zero(b_diff)) is True)

                    if claim_polarity == "REJECTED":
                        if not is_exact_zero:
                            return {
                                "verified": True,
                                "status": "VERIFIED_REFUTATION",
                                "conditional": True,
                                "domain_assumptions": domain_policy,
                                "domain_restrictions": sorted_restr,
                                "details": f"Verified exact refutation at bound candidate value: {expr1_str} != {expr2_str}."
                            }
                        return {
                            "verified": False,
                            "status": "NON_EQUIVALENT",
                            "error_type": "FALSE_REFUTATION",
                            "domain_assumptions": domain_policy,
                            "details": f"Erroneous rejection: at the exact bound candidate value, {expr1_str} equals {expr2_str}."
                        }

                    if is_exact_zero:
                        return {
                            "verified": True,
                            "status": "CONDITIONALLY_EQUIVALENT",
                            "conditional": True,
                            "domain_assumptions": domain_policy,
                            "domain_restrictions": sorted_restr,
                            "details": f"Conditional symbolic equivalence verified at exact bound value(s): {expr1_str} ≡ {expr2_str}."
                        }
                    else:
                        return {
                            "verified": False,
                            "status": "NON_EQUIVALENT",
                            "error_type": "NON_EQUIVALENT_EXPRESSIONS",
                            "domain_assumptions": domain_policy,
                            "details": f"At exact bound value(s), {expr1_str} and {expr2_str} are not equal (exact difference simplifies to {b_diff})."
                        }
                except Exception:
                    pass

        # Evaluate inline Sum(...) subexpressions when present (e.g. Sum(eps/2**(n+1), (n, 1, oo)) == eps/2)
        if e1.has(sp.Sum):
            try:
                e1_doit = e1.doit()
                if not e1_doit.has(sp.Piecewise):
                    e1 = e1_doit
            except Exception:
                pass
        if e2.has(sp.Sum):
            try:
                e2_doit = e2.doit()
                if not e2_doit.has(sp.Piecewise):
                    e2 = e2_doit
            except Exception:
                pass

        # Fast non-integer real numerical refutation probe (short-circuits clearly false trig claims quickly!)
        fast_refuted, _ = _fast_numerical_refute(
            e1, e2, primary_sym,
            var_bounds=var_bounds,
            sign_assumptions=sign_assumptions,
            use_real_domain=use_real_domain,
        )
        if fast_refuted:
            diff = e1 - e2
        else:
            if _prove_trig_zero(e1 - e2, use_real_domain=use_real_domain):
                diff = sp.Integer(0)
            else:
                diff = sp.simplify(sp.trigsimp(e1 - e2))
        if diff != 0 and not fast_refuted:
            try:
                diff_log = sp.simplify(sp.logcombine(e1 - e2, force=False))
                if diff_log == 0:
                    diff = 0
                elif use_real_domain and e1.has(sp.log) and e2.has(sp.log) and not any(
                    isinstance(node, sp.log)
                    and len(node.args) == 1
                    and isinstance(node.args[0], sp.Pow)
                    and node.args[0].exp.is_Integer
                    and int(node.args[0].exp) % 2 == 0
                    for expr_node in (e1, e2)
                    for node in sp.preorder_traversal(expr_node)
                ):
                    if sp.simplify(sp.logcombine(e1 - e2, force=True)) == 0:
                        diff = 0
                elif use_real_domain and any(
                    isinstance(node, sp.log)
                    and len(node.args) == 1
                    and isinstance(node.args[0], sp.Pow)
                    and len(node.args[0].exp.free_symbols) > 0
                    for expr_node in (e1, e2)
                    for node in sp.preorder_traversal(expr_node)
                ):
                    if sp.simplify(sp.logcombine(e1 - e2, force=True)) == 0:
                        diff = 0
            except Exception:
                pass

        # Piecewise / branch sign-scoped, shifted linear-domain, and connected-interval conditional equivalence
        # e.g. For h > 0: |h|/h = h/h; For x > 0: atan(x) + atan(1/x) = pi/2; For -pi/2 <= x <= pi/2: asin(sin(x)) = x
        if diff != 0 and not fast_refuted and use_real_domain and (has_sign_assumptions or has_shifted_bounds):
            try:
                e1_signed = _apply_real_negative_odd_roots(safe_sympify(norm1, locals=signed_local_syms))
                e2_signed = _apply_real_negative_odd_roots(safe_sympify(norm2, locals=signed_local_syms))
                if shifted_subs:
                    e1_signed = e1_signed.subs(shifted_subs)
                    e2_signed = e2_signed.subs(shifted_subs)
                signed_diff = sp.Integer(0) if _prove_trig_zero(e1_signed - e2_signed, use_real_domain=True) else sp.simplify(sp.trigsimp(e1_signed - e2_signed))
                if signed_diff != 0:
                    try:
                        # Factor polynomial radicands after shift substitution so SymPy splits positive-factor products cleanly
                        e1_fac = e1_signed.replace(
                            lambda n: isinstance(n, sp.Pow) and isinstance(n.exp, sp.Rational) and n.exp.q % 2 == 0,
                            lambda n: sp.Pow(sp.factor(n.base), n.exp)
                        )
                        e2_fac = e2_signed.replace(
                            lambda n: isinstance(n, sp.Pow) and isinstance(n.exp, sp.Rational) and n.exp.q % 2 == 0,
                            lambda n: sp.Pow(sp.factor(n.base), n.exp)
                        )
                        signed_diff = sp.simplify(sp.trigsimp(e1_fac - e2_fac))
                    except Exception:
                        pass
                if signed_diff != 0 and (e1_signed.has(sp.log) or e2_signed.has(sp.log)):
                    try:
                        signed_diff = sp.simplify(sp.logcombine(signed_diff, force=False))
                    except Exception:
                        pass
                # Connected-interval derivative-zero prover (for atan(x)+atan(1/x)=pi/2 on x>0, asin(sin(x))=x on [-pi/2,pi/2], etc.)
                if signed_diff != 0 and primary_sym is not None and (e1.free_symbols | e2.free_symbols) == {primary_sym}:
                    p_nm = str(primary_sym)
                    b_p_iv = var_bounds.get(p_nm) if not (var_bounds.get(p_nm) or {}).get("bad") else None
                    lo_iv = b_p_iv["lo"] if b_p_iv else None
                    hi_iv = b_p_iv["hi"] if b_p_iv else None
                    ops_iv = sign_assumptions.get(p_nm, set())
                    if lo_iv is None and '>' in ops_iv:
                        lo_iv = (sp.Integer(0), True)
                    elif lo_iv is None and '>=' in ops_iv:
                        lo_iv = (sp.Integer(0), False)
                    if hi_iv is None and '<' in ops_iv:
                        hi_iv = (sp.Integer(0), True)
                    elif hi_iv is None and '<=' in ops_iv:
                        hi_iv = (sp.Integer(0), False)
                    if (lo_iv is not None or hi_iv is not None) and _prove_zero_on_connected_interval(e1 - e2, primary_sym, lo_iv, hi_iv, signed_subs=shifted_subs or None):
                        signed_diff = sp.Integer(0)
                denom_domain_ok = True
                if signed_diff == 0 and has_shifted_bounds and restrictions_1 != restrictions_2 and primary_sym is not None:
                    b_primary = var_bounds.get(str(primary_sym))
                    if b_primary and not b_primary["bad"]:
                        lo_b, hi_b = b_primary["lo"], b_primary["hi"]
                        iv_sym = sp.Interval(
                            lo_b[0] if lo_b is not None else -sp.oo,
                            hi_b[0] if hi_b is not None else sp.oo,
                            left_open=(lo_b[1] if lo_b is not None else True),
                            right_open=(hi_b[1] if hi_b is not None else True),
                        )
                        try:
                            raw_e1_d = safe_sympify(norm1, locals=local_syms, evaluate=False)
                            raw_e2_d = safe_sympify(norm2, locals=local_syms, evaluate=False)
                            d1_zeros = sp.EmptySet
                            d2_zeros = sp.EmptySet
                            for atom in sp.preorder_traversal(raw_e1_d):
                                if isinstance(atom, sp.Pow) and (atom.exp.is_negative or (atom.exp.is_Number and float(atom.exp) < 0)):
                                    z = sp.solveset(sp.Eq(atom.base, 0), primary_sym, domain=iv_sym)
                                    if isinstance(z, (sp.FiniteSet, sp.EmptySet.__class__)) or z is sp.EmptySet:
                                        d1_zeros = d1_zeros | z
                                    else:
                                        denom_domain_ok = False
                            for atom in sp.preorder_traversal(raw_e2_d):
                                if isinstance(atom, sp.Pow) and (atom.exp.is_negative or (atom.exp.is_Number and float(atom.exp) < 0)):
                                    z = sp.solveset(sp.Eq(atom.base, 0), primary_sym, domain=iv_sym)
                                    if isinstance(z, (sp.FiniteSet, sp.EmptySet.__class__)) or z is sp.EmptySet:
                                        d2_zeros = d2_zeros | z
                                    else:
                                        denom_domain_ok = False
                            if denom_domain_ok and d1_zeros != d2_zeros:
                                denom_domain_ok = False
                        except Exception:
                            denom_domain_ok = False
                # If shifted closed-bound (both non-strict) was mapped via (lo + hi*w)/(1+w), check hi endpoint too
                if signed_diff == 0 and denom_domain_ok and has_shifted_bounds and primary_sym is not None:
                    b_primary = var_bounds.get(str(primary_sym))
                    if b_primary and b_primary["lo"] and b_primary["hi"] and not b_primary["lo"][1] and not b_primary["hi"][1]:
                        try:
                            v1_hi = complex(e1.subs(primary_sym, float(b_primary["hi"][0])).evalf())
                            v2_hi = complex(e2.subs(primary_sym, float(b_primary["hi"][0])).evalf())
                            if abs(v1_hi - v2_hi) > 1e-6:
                                denom_domain_ok = False
                        except Exception:
                            denom_domain_ok = False
                if signed_diff == 0 and denom_domain_ok:
                    return {
                        "verified": True,
                        "status": "CONDITIONALLY_EQUIVALENT",
                        "conditional": True,
                        "domain_assumptions": domain_policy,
                        "stated_restrictions": sorted(list(stated_restrictions), key=str),
                        "domain_restrictions": sorted_restr,
                        "details": f"Conditional symbolic equivalence verified under stated domain/sign assumption(s): {expr1_str} ≡ {expr2_str}."
                    }
            except Exception:
                pass

        if diff == 0:
            # Fundamental Pythagorean trigonometric square-difference identities:
            # sec^2(u) - tan^2(u) = 1, tan^2(u) - sec^2(u) = -1, 1/cos^2(u) - tan^2(u) = 1,
            # csc^2(u) - cot^2(u) = 1, cot^2(u) - csc^2(u) = -1, 1/sin^2(u) - cot^2(u) = 1.
            def _is_pythagorean_trig_square_diff_identity(lhs_e, rhs_e):
                def _is_cos_pole_sq(term):
                    # Matches ±sec(u)^2 or ±cos(u)^(-2)
                    t_abs = -term if (isinstance(term, sp.Mul) and -1 in term.args) else term
                    if isinstance(t_abs, sp.Pow) and t_abs.exp == 2 and isinstance(t_abs.base, sp.sec):
                        return True
                    if isinstance(t_abs, sp.Pow) and t_abs.exp == -2 and isinstance(t_abs.base, sp.cos):
                        return True
                    return False

                def _is_tan_sq(term):
                    t_abs = -term if (isinstance(term, sp.Mul) and -1 in term.args) else term
                    return isinstance(t_abs, sp.Pow) and t_abs.exp == 2 and isinstance(t_abs.base, sp.tan)

                def _is_sin_pole_sq(term):
                    t_abs = -term if (isinstance(term, sp.Mul) and -1 in term.args) else term
                    if isinstance(t_abs, sp.Pow) and t_abs.exp == 2 and isinstance(t_abs.base, sp.csc):
                        return True
                    if isinstance(t_abs, sp.Pow) and t_abs.exp == -2 and isinstance(t_abs.base, sp.sin):
                        return True
                    return False

                def _is_cot_sq(term):
                    t_abs = -term if (isinstance(term, sp.Mul) and -1 in term.args) else term
                    return isinstance(t_abs, sp.Pow) and t_abs.exp == 2 and isinstance(t_abs.base, sp.cot)

                for non_const, const_side in ((lhs_e, rhs_e), (rhs_e, lhs_e)):
                    if const_side in (1, -1):
                        terms = sp.Add.make_args(non_const)
                        if len(terms) == 2:
                            if any(_is_cos_pole_sq(t) for t in terms) and any(_is_tan_sq(t) for t in terms):
                                return True
                            if any(_is_sin_pole_sq(t) for t in terms) and any(_is_cot_sq(t) for t in terms):
                                return True
                return False

            poles_equal, poles_1, poles_2, pole_dom = _compare_pole_sets()
            if poles_1 is not None and poles_2 is not None:
                has_pole_mismatch = not poles_equal
            else:
                has_pole_mismatch = (restrictions_1 != restrictions_2) and not poles_equal
            has_ineq_mismatch = not _ineq_sets_equal()

            if (has_pole_mismatch or has_ineq_mismatch) and not _is_pythagorean_trig_square_diff_identity(e1, e2):
                mismatched = (restrictions_1 ^ restrictions_2) | (ineq_1 ^ ineq_2)

                # Set-theoretic pole-exclusion coverage check on pole_dom:
                # Computes exact excluded points from stated_restrictions and checks Delta = (P1 ^ P2) <= S_stated!
                set_theoretic_poles_covered = False
                if has_pole_mismatch and poles_1 is not None and poles_2 is not None and pole_dom is not None and primary_sym is not None:
                    try:
                        pole_delta = (poles_1 - poles_2) | (poles_2 - poles_1)
                        if pole_delta is sp.EmptySet:
                            set_theoretic_poles_covered = True
                        else:
                            stated_pole_factors = []
                            for sr in stated_restrictions:
                                if isinstance(sr, (int, float)):
                                    stated_pole_factors.append(primary_sym - sp.nsimplify(sr, rational=True))
                                elif isinstance(sr, str) and '!=' in sr:
                                    s_main = sr.split(',')[0].strip()
                                    sl_s, sr_s = [p.strip() for p in s_main.split('!=', 1)]
                                    if _re.search(r'(?:^|[^a-zA-Z])[nk]\s*\*?\s*pi|\bpi\s*\*?\s*[nk]\b', sr_s):
                                        # Periodic family x != a + b*n -> build ImageSet
                                        continue
                                    try:
                                        sl_e = safe_sympify(_normalize_math_expr(sl_s), locals=local_syms)
                                        sr_e = safe_sympify(_normalize_math_expr(sr_s), locals=local_syms)
                                        diff_sr = sl_e - sr_e
                                        if diff_sr.free_symbols <= {primary_sym}:
                                            stated_pole_factors.append(diff_sr)
                                    except Exception:
                                        pass
                            stated_excl = _union_pole_zeros_on_domain(stated_pole_factors, pole_dom) or sp.EmptySet
                            # Also add explicit periodic families like "x != pi*n/2, n ∈ Z" or "x != n*pi, n ∈ Z"
                            for sr in stated_restrictions:
                                if isinstance(sr, str) and '!=' in sr and _re.search(r'(?:^|[^a-zA-Z])[nk]\s*\*?\s*pi|\bpi\s*\*?\s*[nk]\b', sr):
                                    s_main = sr.split(',')[0].strip()
                                    sl_s, sr_s = [p.strip() for p in s_main.split('!=', 1)]
                                    if sl_s.strip() == str(primary_sym):
                                        try:
                                            n_p = sp.Symbol('n', integer=True)
                                            k_p = sp.Symbol('k', integer=True)
                                            fam_e = safe_sympify(_normalize_math_expr(sr_s), locals={**make_base_locals(), 'n': n_p, 'k': k_p})
                                            p_used = n_p if n_p in fam_e.free_symbols else (k_p if k_p in fam_e.free_symbols else None)
                                            if p_used is not None and fam_e.free_symbols == {p_used}:
                                                img = sp.ImageSet(sp.Lambda(p_used, fam_e), sp.S.Integers)
                                                inter_img = pole_dom.intersect(img) if pole_dom is not sp.S.Reals else img
                                                if not isinstance(inter_img, sp.ConditionSet):
                                                    stated_excl = stated_excl | inter_img
                                        except Exception:
                                            pass
                            # Check subset via exact difference or finite-point containment
                            if pole_delta.is_subset(stated_excl) is True:
                                set_theoretic_poles_covered = True
                            elif isinstance(pole_delta, sp.FiniteSet) and isinstance(stated_excl, sp.FiniteSet):
                                d_vals = [float(sp.N(pt, 25)) for pt in pole_delta]
                                s_vals = [float(sp.N(pt, 25)) for pt in stated_excl]
                                if all(any(abs(dv - sv) < 1e-9 for sv in s_vals) for dv in d_vals):
                                    set_theoretic_poles_covered = True
                    except Exception:
                        set_theoretic_poles_covered = False

                # Set-theoretic real inequality domain coverage check:
                # If stated inequalities restrict x to Dom_stated <= Dom_1 ∩ Dom_2, inequality mismatch is covered!
                set_theoretic_ineq_covered = not has_ineq_mismatch
                if has_ineq_mismatch and primary_sym is not None:
                    try:
                        d1_iq = _solve_ineq_set_real(ineq_1)
                        d2_iq = _solve_ineq_set_real(ineq_2)
                        req_iq = d1_iq.intersect(d2_iq) if (d1_iq is not None and d2_iq is not None) else None
                        stated_iq_strs = {sr for sr in stated_restrictions if isinstance(sr, str) and _re.search(r'(?:>=|<=|>|<)', sr) and '!=' not in sr}
                        if req_iq is not None and stated_iq_strs:
                            stated_iq_dom = _solve_ineq_set_real(stated_iq_strs)
                            if stated_iq_dom is not None and stated_iq_dom is not sp.EmptySet and stated_iq_dom.is_subset(req_iq) is True:
                                set_theoretic_ineq_covered = True
                    except Exception:
                        pass

                # Limit Replacement Theorem: When simplifying algebraically inside a finite limit
                # \lim_{x -> c} f(x), equality only needs to hold on a punctured neighborhood 0 < |x - c| < delta.
                limit_target_var = None
                limit_target_val = None
                prompt_for_lim = str(claim.get("userPrompt") or "")
                m_lim_prompt = (
                    _re.search(r'\\lim_\{?\s*([a-zA-Z])\s*\\to\s*([-+]?\d+(?:\.\d+)?(?:/\d+)?)\s*\}?', prompt_for_lim) or
                    _re.search(r'\blimit\b[^\n]{0,60}\bas\s+([a-zA-Z])\s+(?:approaches|->|→|\\to)\s*([-+]?\d+(?:\.\d+)?(?:/\d+)?)', prompt_for_lim, flags=_re.IGNORECASE)
                )
                if m_lim_prompt:
                    try:
                        limit_target_var = m_lim_prompt.group(1).strip()
                        limit_target_val = float(sp.N(safe_sympify(m_lim_prompt.group(2).strip()), 20))
                    except Exception:
                        limit_target_var = None
                        limit_target_val = None

                prompt_for_log = str(claim.get("userPrompt") or "")
                is_log_solve_prompt = bool(_re.search(r'\bsolve\b', prompt_for_log, _re.IGNORECASE) and _re.search(r'(?:\\ln|\\log|\bln\b|\blog\b)', prompt_for_log, _re.IGNORECASE))

                def _is_restriction_stated(r):
                    if is_log_solve_prompt and e1.has(sp.log) and e2.has(sp.log) and isinstance(r, str) and r.endswith("> 0"):
                        return True
                    if limit_target_val is not None and primary_sym is not None and str(primary_sym) == limit_target_var:
                        if isinstance(r, (int, float)) and abs(float(r) - limit_target_val) < 1e-9:
                            return True
                        if isinstance(r, str):
                            m_ineq_lim = _re.match(r'^(.+?)\s*(>=|>)\s*0$', r.strip())
                            if m_ineq_lim:
                                try:
                                    g_expr = safe_sympify(m_ineq_lim.group(1).strip(), locals=local_syms)
                                    g_at_c = complex(sp.N(g_expr.subs(primary_sym, limit_target_val), 20))
                                    if abs(g_at_c.imag) < 1e-9 and g_at_c.real > 1e-9:
                                        return True
                                except Exception:
                                    pass
                    if r in stated_restrictions:
                        return True
                    if (r == 0 or r == 0.0) and primary_sym is not None and '_' in str(primary_sym):
                        if any(isinstance(s, str) and _re.search(r'\b(?:r_s|rs|2\s*G\s*M|Schwarzschild|black\s+hole|radius)\b', s, _re.IGNORECASE) for s in extra_condSources):
                            return True
                    if isinstance(r, (int, float)):
                        if abs(float(r)) < 1e-9 and primary_sym is not None and str(primary_sym) in strict_nonzero_vars:
                            return True
                        return any(
                            (isinstance(sr, (int, float)) and abs(sr - r) < 1e-9) or
                            (isinstance(sr, str) and sr.endswith(f"!= {r:g}"))
                            for sr in stated_restrictions
                        )
                    r_norm = str(r).replace(" ", "")
                    for sr in stated_restrictions:
                        sr_norm = str(sr).replace(" ", "")
                        if r_norm == sr_norm:
                            return True
                    for src_s in extra_condSources:
                        if isinstance(src_s, str):
                            src_clean = src_s.replace(" ", "")
                            if _re.search(r'(?<![a-zA-Z0-9_-])' + _re.escape(r_norm), src_clean):
                                return True
                    if isinstance(r, str) and '!=' in r and ',' not in r:
                        try:
                            rl, rr = [p.strip() for p in r.split('!=', 1)]
                            expr_r = sp.simplify(safe_sympify(_normalize_math_expr(rl), locals=local_syms) - safe_sympify(_normalize_math_expr(rr), locals=local_syms))
                            for sr in stated_restrictions:
                                if not isinstance(sr, str) or '!=' not in sr or ',' in sr:
                                    continue
                                sl, srhs = [p.strip() for p in sr.split('!=', 1)]
                                expr_s = sp.simplify(safe_sympify(_normalize_math_expr(sl), locals=local_syms) - safe_sympify(_normalize_math_expr(srhs), locals=local_syms))
                                if expr_r.has(sp.sin, sp.cos, sp.tan, sp.sec, sp.csc, sp.cot) and not expr_s.has(sp.sin, sp.cos, sp.tan, sp.sec, sp.csc, sp.cot):
                                    continue
                                if sp.simplify(expr_r - expr_s) == 0 or sp.simplify(expr_r + expr_s) == 0:
                                    return True
                        except Exception:
                            pass
                    return False

                poles_satisfied = (not has_pole_mismatch) or set_theoretic_poles_covered or (
                    bool(restrictions_1 ^ restrictions_2) and all(_is_restriction_stated(r) for r in (restrictions_1 ^ restrictions_2))
                )
                ineqs_satisfied = (not has_ineq_mismatch) or set_theoretic_ineq_covered or (
                    bool(ineq_1 ^ ineq_2) and all(_is_restriction_stated(r) for r in (ineq_1 ^ ineq_2))
                )

                if poles_satisfied and ineqs_satisfied and (mismatched or set_theoretic_poles_covered or set_theoretic_ineq_covered):
                    return {
                        "verified": True,
                        "status": "CONDITIONALLY_EQUIVALENT",
                        "conditional": True,
                        "domain_assumptions": domain_policy,
                        "stated_restrictions": sorted(list(stated_restrictions), key=str),
                        "domain_restrictions": sorted_restr,
                        "details": f"Conditional symbolic equivalence verified under stated restriction(s) {sorted_restr}: {expr1_str} ≡ {expr2_str}."
                    }

                return {
                    "verified": False,
                    "status": "NON_EQUIVALENT",
                    "error_type": "DOMAIN_RESTRICTION_MISMATCH",
                    "domain_assumptions": domain_policy,
                    "domain_restrictions": sorted_restr,
                    "details": f"Expressions {expr1_str} and {expr2_str} simplify to the same form except for domain restriction(s) {sorted_restr}, where one expression is undefined in the {domain_policy} domain."
                }
            details = f"Symbolic equivalence proven ({domain_policy} domain): {expr1_str} ≡ {expr2_str} (Difference simplifies to 0)."
            if sorted_restr:
                details += f" Domain restrictions: {sorted_restr}."
            return {
                "verified": True,
                "status": "VERIFIED",
                "conditional": False,
                "equivalence_mode": "unconditional_identity",
                "domain_assumptions": domain_policy,
                "details": details,
                "domain_restrictions": sorted_restr
            }
        else:
            # Tier 2: Conditional Symbolic Equivalence Under Grounded Active Assumptions
            active_assumptions_raw = claim.get("active_assumptions")
            if isinstance(active_assumptions_raw, list) and len(active_assumptions_raw) > 0:
                cond_res = _verify_conditional_under_assumptions(
                    e1=e1,
                    e2=e2,
                    norm1=norm1,
                    norm2=norm2,
                    expr1_str=expr1_str,
                    expr2_str=expr2_str,
                    active_assumptions=active_assumptions_raw,
                    local_syms=local_syms,
                    use_real_domain=use_real_domain,
                    domain_policy=domain_policy,
                    stated_restrictions=stated_restrictions,
                    sorted_restr=sorted_restr,
                    restrictions_1=restrictions_1,
                    restrictions_2=restrictions_2,
                    positive_vars=claim.get("positive_vars") or [],
                    var_bounds=var_bounds,
                    sign_assumptions=sign_assumptions,
                    extra_cond_sources=extra_condSources,
                )
                if cond_res is not None:
                    return cond_res

            ce_obj = _find_clean_counterexample(
                e1, e2, primary_sym,
                var_bounds=var_bounds,
                sign_assumptions=sign_assumptions,
                use_real_domain=use_real_domain,
            )
            counterexample = ce_obj["summary"] if ce_obj else None
            ce_note = f" Counterexample in {domain_policy} domain: {counterexample}." if counterexample else ""
            simp_lhs = None
            simp_lhs_latex = None
            try:
                s_e1 = sp.simplify(sp.trigsimp(e1))
                simp_lhs = str(s_e1)
                simp_lhs_latex = sp.latex(s_e1)
            except Exception:
                pass
            assumption_fail_note = ""
            if isinstance(active_assumptions_raw, list) and len(active_assumptions_raw) > 0:
                eq_list = [a.get("equation") if isinstance(a, dict) else str(a) for a in active_assumptions_raw[:4]]
                assumption_fail_note = f" Also not conditionally equivalent under active assumption(s) [{'; '.join(e for e in eq_list if e)}]."
            res_non_eq = {
                "verified": False,
                "status": "NON_EQUIVALENT",
                "error_type": "NON_EQUIVALENT_EXPRESSIONS",
                "domain_assumptions": domain_policy,
                "details": f"Expressions {expr1_str} and {expr2_str} are not algebraically equivalent over the {domain_policy} domain (Difference simplifies to {diff}).{ce_note}{assumption_fail_note}"
            }
            if ce_obj is not None:
                res_non_eq["counterexample"] = ce_obj
            if simp_lhs is not None:
                res_non_eq["simplified_lhs"] = simp_lhs
                res_non_eq["simplified_lhs_latex"] = simp_lhs_latex
            return res_non_eq
    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}


def _verify_conditional_under_assumptions(
    e1, e2, norm1, norm2, expr1_str, expr2_str,
    active_assumptions, local_syms, use_real_domain, domain_policy,
    stated_restrictions, sorted_restr, restrictions_1, restrictions_2,
    positive_vars, var_bounds, sign_assumptions, extra_cond_sources
):
    """
    Exact SymPy conditional symbolic equivalence verifier under grounded active assumptions.

    Distinguishes:
      - Consistent assumptions that entail e1 == e2 (via acyclic symbolic substitution or
        exact polynomial ideal membership via Groebner basis) while preserving domain restrictions
        -> CONDITIONALLY_EQUIVALENT (verified=True)
      - Mutually contradictory / domain-violating active assumptions
        -> INCONSISTENT_ASSUMPTIONS (verified=False; prevents ex falso quodlibet)
      - Dropped denominator/domain restrictions from assumptions or expressions
        -> DOMAIN_RESTRICTION_MISMATCH (verified=False)
      - Non-entailed expressions (invalid algebra even under valid assumptions)
        -> None (caller returns NON_EQUIVALENT fail-closed)
    """
    if not isinstance(active_assumptions, list) or len(active_assumptions) == 0:
        return None

    # 1. Check sign/bound contradictions upfront (e.g. x > 5 and x < 2, or x > 0 and x < 0)
    for v_nm, b_ent in (var_bounds or {}).items():
        if b_ent and b_ent.get("bad"):
            return {
                "verified": False,
                "status": "INCONSISTENT_ASSUMPTIONS",
                "error_type": "INCONSISTENT_ASSUMPTIONS",
                "conditional": False,
                "domain_assumptions": domain_policy,
                "details": f"Contradictory domain bounds on '{v_nm}'; conditional equivalence cannot be established from inconsistent assumptions."
            }
    for v_nm, ops in (sign_assumptions or {}).items():
        if ('>' in ops and ('<' in ops or '<=' in ops)) or ('<' in ops and ('>' in ops or '>=' in ops)):
            return {
                "verified": False,
                "status": "INCONSISTENT_ASSUMPTIONS",
                "error_type": "INCONSISTENT_ASSUMPTIONS",
                "conditional": False,
                "domain_assumptions": domain_policy,
                "details": f"Contradictory sign assumptions on '{v_nm}'; conditional equivalence cannot be established from inconsistent assumptions."
            }

    # 2. Build unified symbol table across expressions + assumptions
    raw_eq_items = []
    combined_norm_text = f"{norm1} {norm2}"
    for item in active_assumptions[:12]:
        if isinstance(item, str):
            eq_s = item.strip()
            meta = {"equation": eq_s, "provenance": "PROBLEM_EXPLICIT"}
        elif isinstance(item, dict) and item.get("equation"):
            eq_s = str(item.get("equation")).strip()
            meta = item
        else:
            continue
        if "=" not in eq_s:
            continue
        l_raw, r_raw = [p.strip() for p in eq_s.split("=", 1)]
        if not l_raw or not r_raw:
            continue
        l_n = _normalize_math_expr(l_raw, use_real_domain=use_real_domain)
        r_n = _normalize_math_expr(r_raw, use_real_domain=use_real_domain)
        combined_norm_text += f" {l_n} {r_n}"
        raw_eq_items.append((eq_s, l_n, r_n, meta))

    if not raw_eq_items:
        return None

    single_tokens = set(_re.findall(r'\b([a-zA-Z])\b', _re.sub(r'\b\d+(?:\.\d+)?[eE][+-]?\d+\b', '', combined_norm_text)))
    # Also include variables explicitly named in positive_vars
    for pv in (positive_vars or []):
        if isinstance(pv, str) and len(pv) == 1 and pv.isalpha():
            single_tokens.add(pv)
    RESERVED_WORDS = RESERVED_MATH_WORDS | GREEK_VAR_NAMES

    def _split_jux(expr_n: str) -> str:
        def _repl(m):
            w = m.group(0)
            if w in RESERVED_WORDS or len(w) <= 1:
                return w
            if all(ch.isalpha() for ch in w) and (any(ch in single_tokens for ch in w) or (len(w) <= 3 and w.islower()) or (len(w) == 2 and w.isupper())):
                return "*".join(list(w))
            return w
        return _re.sub(r'\b[a-zA-Z]{2,}\b', _repl, expr_n)

    norm1_c = _split_jux(norm1)
    norm2_c = _split_jux(norm2)
    split_items = []
    all_ident_src = f"{norm1_c} {norm2_c}"
    for eq_s, l_n, r_n, meta in raw_eq_items:
        l_s = _split_jux(l_n)
        r_s = _split_jux(r_n)
        all_ident_src += f" {l_s} {r_s}"
        split_items.append((eq_s, l_s, r_s, meta))

    all_idents = set(_re.findall(r'\b([a-zA-Z_][a-zA-Z0-9_]*)\b', _re.sub(r'\b\d+(?:\.\d+)?[eE][+-]?\d+\b', '', all_ident_src))) - RESERVED_MATH_WORDS
    cond_locals = make_base_locals()
    for ident in all_idents:
        if ident == 'I':
            cond_locals[ident] = sp.I
        elif ident in local_syms:
            cond_locals[ident] = local_syms[ident]
        elif use_real_domain:
            cond_locals[ident] = sp.Symbol(ident, real=True)
        else:
            cond_locals[ident] = sp.Symbol(ident)

    try:
        e1_c = safe_sympify(norm1_c, locals=cond_locals)
        e2_c = safe_sympify(norm2_c, locals=cond_locals)
    except Exception:
        return None

    def _extract_raw_denoms(expr_str_n):
        ds = []
        try:
            raw_e = safe_sympify(expr_str_n, locals=cond_locals, evaluate=False)
            for atom in sp.preorder_traversal(raw_e):
                if isinstance(atom, sp.Pow) and (atom.exp.is_negative or (atom.exp.is_Number and float(atom.exp) < 0)):
                    if atom.base.free_symbols:
                        ds.append(atom.base)
        except Exception:
            pass
        return ds

    parsed_assumptions = []
    param_groups = {}
    for eq_s, l_s, r_s, meta in split_items:
        try:
            lhs_e = safe_sympify(l_s, locals=cond_locals)
            rhs_e = safe_sympify(r_s, locals=cond_locals)
            res_e = lhs_e - rhs_e
            denoms = _extract_raw_denoms(l_s) + _extract_raw_denoms(r_s)
            entry = {
                "equation": eq_s,
                "lhs": lhs_e,
                "rhs": rhs_e,
                "residual": res_e,
                "denoms": denoms,
                "provenance": str(meta.get("provenance") or "PROBLEM_EXPLICIT"),
                "requires_identity_check": bool(meta.get("requires_identity_check")),
                "target_constraint": meta.get("target_constraint"),
                "domain_restrictions": list(meta.get("domain_restrictions") or [])
            }
            if entry["requires_identity_check"] and entry["target_constraint"]:
                param_groups.setdefault(str(entry["target_constraint"]), []).append(entry)
            else:
                parsed_assumptions.append(entry)
        except Exception:
            continue

    # 3. Validate any fresh-parameter parameterization identically against its target constraint before admitting
    for target_eq_str, grp in param_groups.items():
        if "=" not in target_eq_str:
            continue
        try:
            tl_r, tr_r = [p.strip() for p in target_eq_str.split("=", 1)]
            tl_e = safe_sympify(_split_jux(_normalize_math_expr(tl_r, use_real_domain=use_real_domain)), locals=cond_locals)
            tr_e = safe_sympify(_split_jux(_normalize_math_expr(tr_r, use_real_domain=use_real_domain)), locals=cond_locals)
            p_subs = {}
            for ent in grp:
                if isinstance(ent["lhs"], sp.Symbol):
                    p_subs[ent["lhs"]] = ent["rhs"]
            if p_subs:
                chk = sp.simplify(sp.expand((tl_e - tr_e).subs(p_subs)))
                if chk == 0:
                    parsed_assumptions.extend(grp)
        except Exception:
            continue

    if not parsed_assumptions:
        return None

    # 4. Build acyclic directed substitution map (for elimination & chained substitutions)
    diff_c = e1_c - e2_c
    claim_syms = e1_c.free_symbols | e2_c.free_symbols

    def _build_acyclic_subs(entries):
        sub_map = {}
        used_idx = set()
        # First pass: prefer eliminating variables NOT in claim_syms (e.g. c in a + b + c = 2026)
        # Second pass: explicit single-symbol LHS definitions (e.g. x = y + 1, y = 2z, u = 3^x)
        for pass_num in (1, 2):
            changed = True
            while changed:
                changed = False
                for idx, ent in enumerate(entries):
                    if idx in used_idx:
                        continue
                    res_sub = sp.simplify(ent["residual"].subs(sub_map))
                    if res_sub == 0:
                        used_idx.add(idx)
                        continue
                    # Direct inconsistency check: nonzero constant residual (e.g. 1 = 0 or -1 = 0)
                    if not res_sub.free_symbols and res_sub.is_number and res_sub != 0:
                        return None, None, True  # inconsistent!
                    cand_sym = None
                    if pass_num == 1:
                        # Pick a symbol not in claim_syms that appears linearly with constant nonzero coeff
                        non_claim = sorted(res_sub.free_symbols - claim_syms, key=str)
                        for s_try in non_claim:
                            try:
                                if res_sub.diff(s_try).is_number and res_sub.diff(s_try) != 0 and res_sub.diff(s_try, 2) == 0:
                                    cand_sym = s_try
                                    break
                            except Exception:
                                pass
                    else:
                        if isinstance(ent["lhs"], sp.Symbol) and ent["lhs"] not in ent["rhs"].free_symbols:
                            if ent["lhs"] in res_sub.free_symbols:
                                try:
                                    if res_sub.diff(ent["lhs"]).is_number and res_sub.diff(ent["lhs"]) != 0 and res_sub.diff(ent["lhs"], 2) == 0:
                                        cand_sym = ent["lhs"]
                                except Exception:
                                    pass
                        if cand_sym is None:
                            for s_try in sorted(res_sub.free_symbols, key=str):
                                try:
                                    if res_sub.diff(s_try).is_number and res_sub.diff(s_try) != 0 and res_sub.diff(s_try, 2) == 0:
                                        cand_sym = s_try
                                        break
                                except Exception:
                                    pass
                    if cand_sym is not None:
                        try:
                            sols = sp.solve(res_sub, cand_sym)
                            if len(sols) == 1 and cand_sym not in sols[0].free_symbols:
                                expr_val = sp.simplify(sols[0])
                                # Substitute into existing sub_map values to maintain transitive closure
                                sub_map = {k: sp.simplify(v.subs(cand_sym, expr_val)) for k, v in sub_map.items()}
                                sub_map[cand_sym] = expr_val
                                used_idx.add(idx)
                                changed = True
                        except Exception:
                            pass
        # Final consistency check over remaining residuals under sub_map
        remaining = []
        for idx, ent in enumerate(entries):
            if idx in used_idx:
                continue
            r_sub = sp.simplify(ent["residual"].subs(sub_map))
            if not r_sub.free_symbols and r_sub.is_number and r_sub != 0:
                return None, None, True
            if r_sub != 0:
                remaining.append((ent, r_sub))
        return sub_map, remaining, False

    sub_map, remaining_after_sub, sub_inconsistent = _build_acyclic_subs(parsed_assumptions)
    if sub_inconsistent:
        return {
            "verified": False,
            "status": "INCONSISTENT_ASSUMPTIONS",
            "error_type": "INCONSISTENT_ASSUMPTIONS",
            "conditional": False,
            "domain_assumptions": domain_policy,
            "details": "Active assumptions are mutually contradictory; conditional equivalence cannot be established from inconsistent premises."
        }

    # 5. Build exact Groebner basis over polynomial assumptions (with complexity guard)
    all_cleared_denoms = []
    poly_gens = []
    all_poly_syms = set(e1_c.free_symbols | e2_c.free_symbols)
    for ent in parsed_assumptions:
        all_cleared_denoms.extend(ent["denoms"])
        try:
            num_e, den_e = sp.fraction(sp.together(ent["residual"]))
            if den_e != 1 and den_e.free_symbols:
                all_cleared_denoms.append(den_e)
            num_exp = sp.expand(num_e)
            if num_exp == 0:
                continue
            if not num_exp.free_symbols and num_exp.is_number and num_exp != 0:
                return {
                    "verified": False,
                    "status": "INCONSISTENT_ASSUMPTIONS",
                    "error_type": "INCONSISTENT_ASSUMPTIONS",
                    "conditional": False,
                    "domain_assumptions": domain_policy,
                    "details": "Active assumptions contain a direct algebraic contradiction."
                }
            all_poly_syms |= num_exp.free_symbols
            poly_gens.append(num_exp)
        except Exception:
            pass

    G = None
    ordered_poly_vars = sorted(all_poly_syms, key=str)
    if poly_gens and 1 <= len(ordered_poly_vars) <= 8:
        try:
            all_are_poly = True
            for g_e in poly_gens:
                p_obj = sp.Poly(g_e, *ordered_poly_vars)
                if p_obj.total_degree() > 6 or len(p_obj.terms()) > 40:
                    all_are_poly = False
                    break
            if all_are_poly:
                G = sp.groebner(poly_gens, *ordered_poly_vars, order='grevlex')
                if len(G) == 1 and G[0].is_number and G[0] != 0:
                    return {
                        "verified": False,
                        "status": "INCONSISTENT_ASSUMPTIONS",
                        "error_type": "INCONSISTENT_ASSUMPTIONS",
                        "conditional": False,
                        "domain_assumptions": domain_policy,
                        "details": "Active assumptions form an algebraically inconsistent system (1 lies in the assumption ideal); conditional equivalence is rejected."
                    }
        except Exception:
            G = None

    # 6. Domain-restriction & positivity consistency check against assumptions (e.g. x = 1 with 1/(x-1) or a = 0 with a > 0)
    expr_denoms = _extract_raw_denoms(norm1_c) + _extract_raw_denoms(norm2_c)
    for d_expr in (all_cleared_denoms + expr_denoms):
        try:
            if sub_map:
                d_sub = sp.simplify(d_expr.subs(sub_map))
                if d_sub == 0:
                    return {
                        "verified": False,
                        "status": "INCONSISTENT_ASSUMPTIONS",
                        "error_type": "INCONSISTENT_ASSUMPTIONS",
                        "conditional": False,
                        "domain_assumptions": domain_policy,
                        "details": f"Active assumptions force required denominator ({d_expr}) to equal 0, violating domain restrictions."
                    }
            if G is not None:
                d_num, _ = sp.fraction(sp.together(d_expr))
                if d_num.is_polynomial(*ordered_poly_vars):
                    _, d_rem = G.reduce(sp.expand(d_num))
                    if d_rem == 0:
                        return {
                            "verified": False,
                            "status": "INCONSISTENT_ASSUMPTIONS",
                            "error_type": "INCONSISTENT_ASSUMPTIONS",
                            "conditional": False,
                            "domain_assumptions": domain_policy,
                            "details": f"Active assumptions force required denominator ({d_expr}) to equal 0, violating domain restrictions."
                        }
        except Exception:
            pass

    for pv in (positive_vars or []):
        pv_sym = cond_locals.get(pv)
        if pv_sym is None:
            continue
        try:
            if sub_map and pv_sym in sub_map:
                v_val = sp.simplify(sub_map[pv_sym])
                if v_val.is_number and v_val.is_real and float(sp.N(v_val, 20)) <= 0:
                    return {
                        "verified": False,
                        "status": "INCONSISTENT_ASSUMPTIONS",
                        "error_type": "INCONSISTENT_ASSUMPTIONS",
                        "conditional": False,
                        "domain_assumptions": domain_policy,
                        "details": f"Active assumptions force positive variable '{pv}' = {v_val} <= 0."
                    }
            if G is not None and pv_sym in ordered_poly_vars:
                _, pv_rem = G.reduce(pv_sym)
                if pv_rem.is_number and pv_rem.is_real and float(sp.N(pv_rem, 20)) <= 0:
                    return {
                        "verified": False,
                        "status": "INCONSISTENT_ASSUMPTIONS",
                        "error_type": "INCONSISTENT_ASSUMPTIONS",
                        "conditional": False,
                        "domain_assumptions": domain_policy,
                        "details": f"Active assumptions force positive variable '{pv}' to be <= 0."
                    }
        except Exception:
            pass

    for sr in (stated_restrictions or set()):
        if isinstance(sr, str) and "!=" in sr and "," not in sr:
            try:
                sl_s, sr_s = [p.strip() for p in sr.split("!=", 1)]
                excl_e = safe_sympify(_split_jux(_normalize_math_expr(sl_s, use_real_domain=True)), locals=cond_locals) - safe_sympify(_split_jux(_normalize_math_expr(sr_s, use_real_domain=True)), locals=cond_locals)
                if sub_map and sp.simplify(excl_e.subs(sub_map)) == 0:
                    return {
                        "verified": False,
                        "status": "INCONSISTENT_ASSUMPTIONS",
                        "error_type": "INCONSISTENT_ASSUMPTIONS",
                        "conditional": False,
                        "domain_assumptions": domain_policy,
                        "details": f"Active assumptions violate stated domain exclusion '{sr}'."
                    }
                if G is not None and excl_e.is_polynomial(*ordered_poly_vars):
                    _, ex_rem = G.reduce(sp.expand(excl_e))
                    if ex_rem == 0:
                        return {
                            "verified": False,
                            "status": "INCONSISTENT_ASSUMPTIONS",
                            "error_type": "INCONSISTENT_ASSUMPTIONS",
                            "conditional": False,
                            "domain_assumptions": domain_policy,
                            "details": f"Active assumptions violate stated domain exclusion '{sr}'."
                        }
            except Exception:
                pass

    # 7. Exact Conditional Equivalence Proof: Method A (Acyclic Substitution) & Method B (Groebner Ideal Membership)
    proved_method = None
    if sub_map:
        try:
            diff_sub = sp.simplify(sp.trigsimp(diff_c.subs(sub_map)))
            if diff_sub == 0:
                proved_method = "symbolic_substitution"
            elif remaining_after_sub:
                for _ent, r_sub in remaining_after_sub:
                    if r_sub == 0:
                        continue
                    if sp.simplify(diff_sub - r_sub) == 0 or sp.simplify(diff_sub + r_sub) == 0:
                        proved_method = "symbolic_substitution"
                        break
                    try:
                        ratio = sp.simplify(diff_sub / r_sub)
                        if ratio.is_number and ratio != 0 and ratio not in (sp.zoo, sp.nan, sp.oo, -sp.oo):
                            proved_method = "symbolic_substitution"
                            break
                    except Exception:
                        pass
        except Exception:
            pass

    if proved_method is None and G is not None:
        try:
            d_num, d_den = sp.fraction(sp.together(diff_c))
            d_num_exp = sp.expand(d_num)
            if d_num_exp.is_polynomial(*ordered_poly_vars):
                p_d = sp.Poly(d_num_exp, *ordered_poly_vars)
                if p_d.total_degree() <= 8 and len(p_d.terms()) <= 60:
                    _, rem = G.reduce(d_num_exp)
                    if rem == 0:
                        proved_method = "groebner_ideal_membership"
        except Exception:
            pass

    if proved_method is None:
        return None

    # 8. Enforce domain-restriction preservation (both expression-level and assumption-level cleared denominators)
    assumption_restr_strs = []
    dropped_denoms = []
    expr_denom_set_str = {str(sp.simplify(d)) for d in expr_denoms}

    def _denom_is_covered(d_expr):
        d_simp = sp.simplify(d_expr)
        if d_simp.is_positive is True or d_simp.is_negative is True:
            return True
        if str(d_simp) in expr_denom_set_str:
            return True
        # Positive variables alone (e.g. a > 0 -> a != 0)
        if isinstance(d_simp, sp.Symbol) and str(d_simp) in set(positive_vars or []):
            return True
        # Check stated_restrictions and extra_cond_sources
        d_free = sorted(d_simp.free_symbols, key=str)
        zero_vals = []
        if len(d_free) == 1:
            try:
                for z in sp.solve(d_simp, d_free[0]):
                    if z.is_number and z.is_real:
                        zero_vals.append((str(d_free[0]), float(sp.N(z, 20))))
            except Exception:
                pass
        for sr in (stated_restrictions or set()):
            if isinstance(sr, (int, float)):
                if any(abs(zv - float(sr)) < 1e-9 for _, zv in zero_vals):
                    return True
            elif isinstance(sr, str) and "!=" in sr:
                try:
                    sl_s, sr_s = [p.strip() for p in sr.split("!=", 1)]
                    sr_e = sp.simplify(safe_sympify(_split_jux(_normalize_math_expr(sl_s, use_real_domain=True)), locals=cond_locals) - safe_sympify(_split_jux(_normalize_math_expr(sr_s, use_real_domain=True)), locals=cond_locals))
                    if sp.simplify(d_simp - sr_e) == 0 or sp.simplify(d_simp + sr_e) == 0:
                        return True
                    # Also handle x != 1 covering (x - 1)
                    if len(d_free) == 1 and sr_e.free_symbols == {d_free[0]}:
                        if sp.simplify(d_simp / sr_e).is_number:
                            return True
                except Exception:
                    pass
        # Check extra_cond_sources text directly for explicit x != val
        for src in (extra_cond_sources or []):
            if not isinstance(src, str) or not src:
                continue
            for v_n, zv in zero_vals:
                z_txt = f"{int(round(zv))}" if abs(zv - round(zv)) < 1e-9 else f"{zv:g}"
                if _re.search(rf'\b{_re.escape(v_n)}\s*(?:!=|\\neq|≠|<>)\s*{_re.escape(z_txt)}(?![0-9.])', src):
                    return True
        return False

    for d_expr in all_cleared_denoms:
        d_simp = sp.simplify(d_expr)
        if not d_simp.free_symbols:
            continue
        r_label = f"{d_simp} != 0"
        if r_label not in assumption_restr_strs:
            assumption_restr_strs.append(r_label)
        if not _denom_is_covered(d_simp):
            dropped_denoms.append(r_label)

    # Also check direct expression-side pole mismatch when not stated
    if restrictions_1 != restrictions_2:
        for r_item in (restrictions_1 ^ restrictions_2):
            if r_item not in (stated_restrictions or set()):
                # Check if numeric zero is covered by stated_restrictions strings
                covered_num = False
                if isinstance(r_item, (int, float)):
                    for sr in (stated_restrictions or set()):
                        if (isinstance(sr, (int, float)) and abs(float(sr) - float(r_item)) < 1e-9) or (isinstance(sr, str) and sr.endswith(f"!= {float(r_item):g}")):
                            covered_num = True
                            break
                if not covered_num:
                    dropped_denoms.append(str(r_item))

    if dropped_denoms:
        all_restr = sorted(set([str(x) for x in (sorted_restr or [])] + assumption_restr_strs + dropped_denoms))
        return {
            "verified": False,
            "status": "NON_EQUIVALENT",
            "error_type": "DOMAIN_RESTRICTION_MISMATCH",
            "domain_assumptions": domain_policy,
            "domain_restrictions": all_restr,
            "details": f"Conditional equivalence between {expr1_str} and {expr2_str} holds only when domain restriction(s) {dropped_denoms} are preserved."
        }

    used_eq_strs = [ent["equation"] for ent in parsed_assumptions]
    all_restr_out = sorted(set([str(x) for x in (sorted_restr or [])] + assumption_restr_strs))
    return {
        "verified": True,
        "status": "CONDITIONALLY_EQUIVALENT",
        "conditional": True,
        "equivalence_mode": "conditional_under_assumptions",
        "method": proved_method,
        "used_assumptions": used_eq_strs,
        "domain_assumptions": domain_policy,
        "domain_restrictions": all_restr_out,
        "details": f"Conditional symbolic equivalence verified under active assumption(s) [{'; '.join(used_eq_strs)}]: {expr1_str} = {expr2_str}."
    }


def verify_equation_equivalence(claim: dict) -> dict:
    """
    Verifies whether two conditional equations E1 (L1 = R1) and E2 (L2 = R2) are
    algebraically/trigonometrically equivalent derivation steps (E1 <=> E2).

    Tier 1: Exact residual-ratio equivalence F1 / F2 == c (nonzero constant) via staged trig prover.
            Instantly certifies steps like:
              cos(2*x) = cos(x) + 1  <=>  2*cos(x)^2 - 1 = cos(x) + 1  <=>  2*cos(x)^2 - cos(x) - 2 = 0
            while rejecting algebra blunders like:
              2*cos(x)^2 - 1 = cos(x) + 1  =/=>  2*cos(x)^2 - cos(x) = 0
    Tier 2: Real/periodic solution-set comparison S1 vs S2 over S.Reals or [0, L_common)
            (handles valid nonlinear/bijective transforms and classifies LOST_ROOT / EXTRANEOUS_ROOT_INTRODUCED).
    """
    eq1_raw = claim.get("eq1") or claim.get("equation_1") or claim.get("source_equation")
    eq2_raw = claim.get("eq2") or claim.get("equation_2") or claim.get("target_equation")
    var_name = _normalize_greek_tokens(str(claim.get("variable") or "x")).strip() or "x"
    direction = str(claim.get("direction") or "biconditional").lower()
    allow_superset = direction in ("implication", "forward", "allow_superset")

    if not eq1_raw or not eq2_raw or "=" not in str(eq1_raw) or "=" not in str(eq2_raw):
        return {"verified": False, "status": "UNKNOWN", "reason": "Missing eq1 or eq2 with '=' for equation equivalence check"}

    try:
        eq1_norm = _normalize_math_expr(str(eq1_raw), use_real_domain=True)
        eq2_norm = _normalize_math_expr(str(eq2_raw), use_real_domain=True)
        l1_s, r1_s = [p.strip() for p in eq1_norm.split("=", 1)]
        l2_s, r2_s = [p.strip() for p in eq2_norm.split("=", 1)]

        var_sym = sp.Symbol(var_name, real=True)
        eq_locals = make_base_locals()
        for ident in set(_re.findall(r'\b([a-zA-Z_][a-zA-Z0-9_]*)\b', eq1_norm + " " + eq2_norm)) - RESERVED_MATH_WORDS:
            eq_locals[ident] = sp.Symbol(ident, real=True)
        eq_locals[var_name] = var_sym

        L1 = safe_sympify(l1_s, locals=eq_locals)
        R1 = safe_sympify(r1_s, locals=eq_locals)
        L2 = safe_sympify(l2_s, locals=eq_locals)
        R2 = safe_sympify(r2_s, locals=eq_locals)
        F1 = L1 - R1
        F2 = L2 - R2

        def _extract_eq_poles(side_strs):
            poles = []
            for st in side_strs:
                try:
                    raw = safe_sympify(st, locals=eq_locals, evaluate=False)
                    for atom in sp.preorder_traversal(raw):
                        if isinstance(atom, sp.Pow) and atom.exp.is_negative and atom.base.free_symbols:
                            poles.append(atom.base)
                        elif isinstance(atom, (sp.tan, sp.sec)) and atom.args and atom.args[0].free_symbols:
                            poles.append(sp.cos(atom.args[0]))
                        elif isinstance(atom, (sp.cot, sp.csc)) and atom.args and atom.args[0].free_symbols:
                            poles.append(sp.sin(atom.args[0]))
                except Exception:
                    pass
            return poles

        poles_eq1 = _extract_eq_poles([l1_s, r1_s])
        poles_eq2 = _extract_eq_poles([l2_s, r2_s])

        def _hits_poles(pt_sym, pole_list) -> bool:
            for p_e in pole_list:
                try:
                    pv = p_e.subs(var_sym, pt_sym)
                    if pv in (sp.zoo, sp.nan, sp.oo, -sp.oo):
                        return True
                    pc = complex(sp.N(pv, 20))
                    if not (math.isfinite(pc.real) and math.isfinite(pc.imag)) or abs(pc) < 1e-9:
                        return True
                except Exception:
                    return True
            return False

        # Tier 1: Exact residual equivalence (F1 == c * F2 for nonzero constant c)
        same_residual = False
        if _prove_trig_zero(F1 - F2, use_real_domain=True) or _prove_trig_zero(F1 + F2, use_real_domain=True):
            same_residual = True
        elif F1 != 0 and F2 != 0:
            try:
                ratio = sp.simplify(sp.trigsimp(F1 / F2))
                if ratio.is_number and ratio != 0 and ratio not in (sp.zoo, sp.nan, sp.oo, -sp.oo):
                    same_residual = True
                elif not ratio.is_number and (F1.has(sp.sin, sp.cos, sp.tan, sp.sec, sp.csc, sp.cot) or F2.has(sp.sin, sp.cos, sp.tan, sp.sec, sp.csc, sp.cot)):
                    ratio_e = sp.cancel(sp.together((F1 / F2).rewrite(sp.exp)))
                    if ratio_e.is_number and ratio_e != 0 and ratio_e not in (sp.zoo, sp.nan, sp.oo, -sp.oo):
                        same_residual = True
            except Exception:
                pass

        if same_residual:
            # Verify pole domain didn't secretly restore a removed hole (e.g. (x^2-4)/(x-2)=0 -> x+2=0 is fine,
            # while (x^2-4)/(x-2)=4 -> x+2=4 restores extraneous hole x=2!)
            pole_mismatch = False
            if poles_eq1 != poles_eq2 and (F1.free_symbols | F2.free_symbols) == {var_sym}:
                for p_e in poles_eq1:
                    try:
                        p_zeros = sp.solve(p_e, var_sym)
                        for pz in p_zeros:
                            if not _hits_poles(pz, poles_eq2):
                                v2 = complex(sp.N(F2.subs(var_sym, pz), 20))
                                if abs(v2) < 1e-7:
                                    pole_mismatch = True
                                    break
                    except Exception:
                        pass
            if not pole_mismatch:
                return {
                    "verified": True,
                    "status": "VERIFIED",
                    "method": "residual_equivalence",
                    "details": f"Equation transformation verified: ({eq1_raw}) <=> ({eq2_raw})."
                }

        # Tier 2: Univariate real / fundamental-period solution-set comparison
        all_syms = F1.free_symbols | F2.free_symbols
        if len(all_syms) != 1:
            # Multivariate equations that aren't residual-proportional: check numerical witness refutation
            return {
                "verified": False,
                "status": "NON_EQUIVALENT",
                "error_type": "NON_EQUIVALENT_EQUATIONS",
                "details": f"Equations ({eq1_raw}) and ({eq2_raw}) are not algebraically equivalent."
            }

        target_v = next(iter(all_syms))
        has_trig = F1.has(sp.sin, sp.cos, sp.tan, sp.sec, sp.csc, sp.cot) or F2.has(sp.sin, sp.cos, sp.tan, sp.sec, sp.csc, sp.cot)

        if has_trig:
            denoms = [1]
            for fn_n in (F1.atoms(sp.sin, sp.cos, sp.tan, sp.sec, sp.csc, sp.cot) | F2.atoms(sp.sin, sp.cos, sp.tan, sp.sec, sp.csc, sp.cot)):
                try:
                    p_a = sp.Poly(fn_n.args[0], target_v)
                    if p_a.degree() == 1:
                        cx = sp.nsimplify(p_a.all_coeffs()[0], rational=True)
                        if isinstance(cx, sp.Rational) and cx != 0:
                            denoms.append(int(cx.q))
                except Exception:
                    pass
            lcm_d = 1
            for d_i in denoms:
                lcm_d = (lcm_d * d_i) // _math_gcd(lcm_d, d_i)
            cmp_domain = sp.Interval(0, sp.Integer(2 * lcm_d) * sp.pi, left_open=False, right_open=True)
        else:
            cmp_domain = sp.S.Reals

        def _solve_eq_roots(F_expr, pole_list):
            for f_cand in (F_expr, sp.expand_trig(F_expr) if has_trig else F_expr):
                try:
                    ss = sp.solveset(sp.Eq(f_cand, 0), target_v, domain=sp.S.Reals)
                    if isinstance(ss, sp.ConditionSet):
                        continue
                    dom_ss = cmp_domain.intersect(ss) if cmp_domain is not sp.S.Reals else ss
                    if isinstance(dom_ss, sp.FiniteSet) or dom_ss is sp.EmptySet:
                        vals = []
                        syms = []
                        if isinstance(dom_ss, sp.FiniteSet):
                            for s_it in dom_ss:
                                try:
                                    cv = complex(sp.N(s_it, 25))
                                    if abs(cv.imag) > 1e-10 or not math.isfinite(cv.real):
                                        continue
                                    if _hits_poles(s_it, pole_list):
                                        continue
                                    chk = complex(sp.N(F_expr.subs(target_v, s_it), 25))
                                    if abs(chk) > 1e-6:
                                        continue
                                    if not any(abs(cv.real - prev) < 1e-7 for prev in vals):
                                        vals.append(cv.real)
                                        syms.append(sp.simplify(s_it))
                                except Exception:
                                    continue
                        return vals, syms
                except Exception:
                    continue
            return None, None

        s1_vals, s1_syms = _solve_eq_roots(F1, poles_eq1)
        s2_vals, s2_syms = _solve_eq_roots(F2, poles_eq2)

        if s1_vals is not None and s2_vals is not None:
            only_in_1 = [s1_syms[i] for i, v in enumerate(s1_vals) if not any(abs(v - v2) < 1e-5 for v2 in s2_vals)]
            only_in_2 = [s2_syms[i] for i, v in enumerate(s2_vals) if not any(abs(v - v1) < 1e-5 for v1 in s1_vals)]
            if not only_in_1 and not only_in_2:
                return {
                    "verified": True,
                    "status": "VERIFIED",
                    "method": "solution_set_equivalence",
                    "details": f"Equation transformation verified (identical real solution sets): ({eq1_raw}) <=> ({eq2_raw})."
                }
            if not only_in_1 and only_in_2:
                if allow_superset:
                    return {
                        "verified": True,
                        "status": "VERIFIED_IMPLICATION",
                        "extraneous_introduced": [str(s) for s in only_in_2],
                        "details": f"Forward implication verified ({eq1_raw}) => ({eq2_raw}); candidate(s) {[str(s) for s in only_in_2]} require checking in the original equation."
                    }
                return {
                    "verified": False,
                    "status": "EXTRANEOUS_ROOT",
                    "error_type": "EXTRANEOUS_ROOT_INTRODUCED",
                    "extraneous_roots": [str(s) for s in only_in_2],
                    "details": f"Transformation ({eq1_raw}) -> ({eq2_raw}) introduces extraneous solution(s) {[str(s) for s in only_in_2]}."
                }
            if only_in_1 and not only_in_2:
                return {
                    "verified": False,
                    "status": "LOST_ROOT",
                    "error_type": "LOST_ROOT",
                    "lost_roots": [str(s) for s in only_in_1],
                    "details": f"Transformation ({eq1_raw}) -> ({eq2_raw}) loses valid solution(s) {[str(s) for s in only_in_1]}."
                }
            return {
                "verified": False,
                "status": "NON_EQUIVALENT",
                "error_type": "NON_EQUIVALENT_EQUATIONS",
                "lost_roots": [str(s) for s in only_in_1],
                "extraneous_roots": [str(s) for s in only_in_2],
                "details": f"Equations ({eq1_raw}) and ({eq2_raw}) have different solution sets (lost {[str(s) for s in only_in_1]}, introduced {[str(s) for s in only_in_2]})."
            }

        return {"verified": False, "status": "UNKNOWN", "reason": f"Could not decide equivalence of equations ({eq1_raw}) and ({eq2_raw})"}
    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}


def verify_counterexample_refutation(claim: dict) -> dict:
    """
    Verifies a mathematical counterexample refuting an identity or universal equation claim.
    Expects:
      - lhs, rhs (or equation: "lhs = rhs")
      - variable (default "x")
      - point (e.g. "pi/4", "0", "-1")
      - is_domain_counterexample (optional bool, default False)
    Checks:
      1. Unless is_domain_counterexample is True, the counterexample point must lie in the
         natural real domain of BOTH LHS and RHS (rejects pole counterexamples like x = pi/2 for tan(x)).
      2. LHS(point) != RHS(point) strictly (rejects bogus counterexamples where LHS == RHS).
    """
    lhs_raw = claim.get("lhs")
    rhs_raw = claim.get("rhs")
    eq_raw = claim.get("equation")
    var_str = str(claim.get("variable") or "x").strip()
    pt_raw = claim.get("point")
    points_raw = claim.get("points")
    is_domain_ce = bool(claim.get("is_domain_counterexample", False))

    if (not lhs_raw or not rhs_raw) and eq_raw and "=" in str(eq_raw):
        parts = str(eq_raw).split("=", 1)
        lhs_raw = lhs_raw or parts[0].strip()
        rhs_raw = rhs_raw or parts[1].strip()

    has_points_dict = isinstance(points_raw, dict) and len(points_raw) > 0
    if not lhs_raw or not rhs_raw or (not has_points_dict and (pt_raw is None or str(pt_raw).strip() == "")):
        return {"verified": False, "status": "UNKNOWN", "reason": "Missing lhs, rhs, or counterexample point"}

    try:
        local_syms = {
            "pi": sp.pi, "e": sp.E, "E": sp.E, "oo": sp.oo,
            "sin": sp.sin, "cos": sp.cos, "tan": sp.tan, "sec": sp.sec, "csc": sp.csc, "cot": sp.cot,
            "asin": sp.asin, "acos": sp.acos, "atan": sp.atan,
            "sqrt": sp.sqrt, "log": sp.log, "ln": sp.log, "exp": sp.exp, "Abs": sp.Abs
        }
        bindings_raw = points_raw if has_points_dict else {var_str: pt_raw}
        subs_map = {}
        binding_labels = []
        for k, v in bindings_raw.items():
            k_str = str(k).strip()
            sym = sp.Symbol(k_str, real=True)
            local_syms[k_str] = sym
            v_norm = _normalize_math_expr(str(v), use_real_domain=True)
            v_expr = safe_sympify(v_norm, locals=local_syms)
            v_num = complex(sp.N(v_expr, 25))
            if not (math.isfinite(v_num.real) and math.isfinite(v_num.imag)) or abs(v_num.imag) > 1e-9:
                return {
                    "verified": False,
                    "status": "INVALID_COUNTEREXAMPLE_DOMAIN",
                    "error_type": "INVALID_COUNTEREXAMPLE_DOMAIN",
                    "details": f"Counterexample point {k_str} = {v} is not a finite real number."
                }
            subs_map[sym] = v_expr
            binding_labels.append(f"{k_str} = {v}")

        pt_label = ", ".join(binding_labels)
        pt_display = pt_label if len(binding_labels) > 1 else str(next(iter(subs_map.values())))

        lhs_norm = _normalize_math_expr(str(lhs_raw), use_real_domain=True)
        rhs_norm = _normalize_math_expr(str(rhs_raw), use_real_domain=True)

        lhs_expr = safe_sympify(lhs_norm, locals=local_syms)
        rhs_expr = safe_sympify(rhs_norm, locals=local_syms)

        # Check raw domain poles (denominators, trig poles, log/sqrt domain violations)
        def _eval_and_check_domain(expr):
            for sub in sp.preorder_traversal(expr):
                if isinstance(sub, sp.Pow) and sub.exp.is_Number and sub.exp < 0:
                    b_val = sub.base.subs(subs_map)
                    if b_val in (sp.zoo, sp.nan, sp.oo, -sp.oo) or abs(complex(sp.N(b_val, 25))) < 1e-12:
                        return None, "division by zero"
                elif isinstance(sub, sp.tan):
                    c_val = sp.cos(sub.args[0]).subs(subs_map)
                    if abs(complex(sp.N(c_val, 25))) < 1e-12:
                        return None, "tan pole (cos = 0)"
                elif isinstance(sub, sp.sec):
                    c_val = sp.cos(sub.args[0]).subs(subs_map)
                    if abs(complex(sp.N(c_val, 25))) < 1e-12:
                        return None, "sec pole (cos = 0)"
                elif isinstance(sub, (sp.cot, sp.csc)):
                    s_val = sp.sin(sub.args[0]).subs(subs_map)
                    if abs(complex(sp.N(s_val, 25))) < 1e-12:
                        return None, "cot/csc pole (sin = 0)"
                elif isinstance(sub, sp.log):
                    a_val = complex(sp.N(sub.args[0].subs(subs_map), 25))
                    if abs(a_val.imag) > 1e-9 or a_val.real <= 1e-12:
                        return None, "logarithm argument <= 0"
                elif isinstance(sub, sp.Pow) and sub.exp == sp.Rational(1, 2):
                    r_val = complex(sp.N(sub.base.subs(subs_map), 25))
                    if abs(r_val.imag) > 1e-9 or r_val.real < -1e-12:
                        return None, "negative radicand under real square root"
            val = expr.subs(subs_map)
            if val in (sp.zoo, sp.nan, sp.oo, -sp.oo) or val.has(sp.zoo, sp.nan, sp.oo):
                return None, "undefined expression value"
            c_val = complex(sp.N(val, 25))
            if not (math.isfinite(c_val.real) and math.isfinite(c_val.imag)) or abs(c_val.imag) > 1e-7:
                return None, "non-real evaluation"
            return val, None

        lhs_val, lhs_err = _eval_and_check_domain(lhs_expr)
        rhs_val, rhs_err = _eval_and_check_domain(rhs_expr)

        if lhs_err or rhs_err:
            if is_domain_ce:
                return {
                    "verified": True,
                    "status": "VERIFIED",
                    "point": pt_display,
                    "details": f"Domain counterexample verified at {pt_label} ({lhs_err or rhs_err})."
                }
            return {
                "verified": False,
                "status": "INVALID_COUNTEREXAMPLE_DOMAIN",
                "error_type": "INVALID_COUNTEREXAMPLE_DOMAIN",
                "point": pt_display,
                "details": f"Counterexample {pt_label} lies outside the natural real domain ({lhs_err or rhs_err}) and cannot refute an identity on its domain."
            }

        diff_expr = sp.simplify(lhs_val - rhs_val)
        diff_num = complex(sp.N(diff_expr, 30))
        if diff_expr == 0 or abs(diff_num) < 1e-9:
            return {
                "verified": False,
                "status": "INVALID_COUNTEREXAMPLE",
                "error_type": "INVALID_COUNTEREXAMPLE",
                "point": pt_display,
                "lhs_at_point": str(sp.simplify(lhs_val)),
                "rhs_at_point": str(sp.simplify(rhs_val)),
                "details": f"Point {pt_label} is NOT a valid counterexample because LHS = {sp.simplify(lhs_val)} equals RHS = {sp.simplify(rhs_val)}."
            }

        return {
            "verified": True,
            "status": "VERIFIED",
            "point": pt_display,
            "lhs_at_point": str(sp.simplify(lhs_val)),
            "rhs_at_point": str(sp.simplify(rhs_val)),
            "details": f"Counterexample verified at {pt_label}: LHS = {sp.simplify(lhs_val)} != RHS = {sp.simplify(rhs_val)}."
        }
    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}


def _parse_real_solution_set(spec, var, local_syms):
    """
    Parses interval unions (e.g. '[-3, 1] U (2, oo)'), compound inequalities ('-1 < x < 2'),
    single inequalities ('x >= 3'), excluded sets ('x != 1'), or empty/all-reals into a SymPy Set.
    """
    if isinstance(spec, list):
        parts = [_parse_real_solution_set(item, var, local_syms) for item in spec]
        return sp.Union(*parts) if parts else sp.EmptySet

    raw = str(spec or "").strip()
    if not raw:
        raise ValueError("Empty proposed solution set")

    low = raw.lower()
    if re.search(r"\b(?:no\s+(?:real\s+)?solution|empty\s+set|none)\b|\\emptyset|∅", low):
        return sp.EmptySet
    if re.search(r"\b(?:all\s+real\s+numbers)\b|\\mathbb\{r\}|ℝ", low) and not re.search(r"!=|\\neq|≠|except|excluding", low):
        return sp.S.Reals

    # Clean LaTeX wrappers and interval symbols
    s = raw
    s = re.sub(r"\\left|\\right|\\bigl|\\bigr|\\Bigl|\\Bigr", "", s)
    s = s.replace("\\infty", "oo").replace("∞", "oo").replace("infinity", "oo").replace("inf", "oo")
    s = s.replace("\\cup", " U ").replace("∪", " U ").replace(" union ", " U ").replace(" or ", " U ")
    s = s.replace("\\geq", ">=").replace("\\ge", ">=").replace("≥", ">=")
    s = s.replace("\\leq", "<=").replace("\\le", "<=").replace("≤", "<=")
    s = s.replace("\\neq", "!=").replace("\\ne", "!=").replace("≠", "!=")
    s = s.replace("\u2212", "-")
    s = re.sub(r"^\s*[a-zA-Z]\s*(?:\\in|∈|in)\s*", "", s).strip()

    # Split union components on ' U '
    union_chunks = [c.strip() for c in re.split(r"\s+U\s+", s) if c.strip()]
    parsed_sets = []

    for chunk in union_chunks:
        # 1. Interval notation: [a, b], (a, b), [a, b), (a, b]
        iv_m = re.match(r"^([\[\(])\s*([^,]+?)\s*,\s*([^\]\)]+?)\s*([\]\)])$", chunk)
        if iv_m:
            l_br, a_str, b_str, r_br = iv_m.groups()
            a_sym = safe_sympify(_normalize_math_expr(a_str, use_real_domain=True), locals=local_syms)
            b_sym = safe_sympify(_normalize_math_expr(b_str, use_real_domain=True), locals=local_syms)
            left_open = (l_br == "(") or (a_sym == -sp.oo)
            right_open = (r_br == ")") or (b_sym == sp.oo)
            parsed_sets.append(sp.Interval(a_sym, b_sym, left_open=left_open, right_open=right_open))
            continue

        # 2. Compound inequality: a < x < b, a <= x < b, etc.
        comp_m = re.match(r"^(.+?)\s*(<=|>=|<|>)\s*([a-zA-Z])\s*(<=|>=|<|>)\s*(.+)$", chunk)
        if comp_m:
            a_str, op1, v_mid, op2, b_str = comp_m.groups()
            a_sym = safe_sympify(_normalize_math_expr(a_str, use_real_domain=True), locals=local_syms)
            b_sym = safe_sympify(_normalize_math_expr(b_str, use_real_domain=True), locals=local_syms)
            if op1 in ("<", "<=") and op2 in ("<", "<="):
                parsed_sets.append(sp.Interval(a_sym, b_sym, left_open=(op1 == "<"), right_open=(op2 == "<")))
                continue
            elif op1 in (">", ">=") and op2 in (">", ">="):
                parsed_sets.append(sp.Interval(b_sym, a_sym, left_open=(op2 == ">"), right_open=(op1 == ">")))
                continue

        # 3. Single inequality or exclusion: x >= 2, x < -1, x != 1, 2 < x
        single_m = re.match(r"^(.+?)\s*(<=|>=|!=|<|>)\s*(.+)$", chunk)
        if single_m:
            lhs_s, op_s, rhs_s = single_m.groups()
            lhs_e = safe_sympify(_normalize_math_expr(lhs_s, use_real_domain=True), locals=local_syms)
            rhs_e = safe_sympify(_normalize_math_expr(rhs_s, use_real_domain=True), locals=local_syms)
            if op_s == "!=":
                excl_sol = sp.solveset(sp.Eq(lhs_e, rhs_e), var, domain=sp.S.Reals)
                parsed_sets.append(sp.Complement(sp.S.Reals, excl_sol))
                continue
            rel_map = {"<": sp.Lt, "<=": sp.Le, ">": sp.Gt, ">=": sp.Ge}
            parsed_sets.append(sp.solve_univariate_inequality(rel_map[op_s](lhs_e, rhs_e), var, relational=False))
            continue

        # 4. Singleton set {a}
        brace_m = re.match(r"^\{(.+)\}$", chunk)
        if brace_m:
            elems = [safe_sympify(_normalize_math_expr(e.strip(), use_real_domain=True), locals=local_syms) for e in brace_m.group(1).split(",") if e.strip()]
            parsed_sets.append(sp.FiniteSet(*elems))
            continue

        raise ValueError(f"Unrecognized interval/inequality chunk: {chunk}")

    return sp.Union(*parsed_sets) if len(parsed_sets) > 1 else parsed_sets[0]


def verify_inequality_solution(claim: dict) -> dict:
    """
    Verifies real-domain univariate inequalities (polynomial, rational, absolute value)
    against a proposed interval union or inequality solution set.
    Explicitly catches pole endpoint inclusivity violations (e.g. [2, oo) when x = 2 is a pole).
    """
    ineq_raw = claim.get("inequality")
    var_str = str(claim.get("variable") or "x").strip()
    proposed_raw = claim.get("proposed_intervals") if claim.get("proposed_intervals") is not None else claim.get("proposed_solution")

    if not ineq_raw or proposed_raw is None:
        return {"verified": False, "status": "UNKNOWN", "reason": "Missing inequality or proposed_intervals"}

    try:
        var = sp.Symbol(var_str, real=True)
        local_syms = {
            var_str: var, "pi": sp.pi, "e": sp.E, "E": sp.E, "oo": sp.oo,
            "sin": sp.sin, "cos": sp.cos, "tan": sp.tan, "sec": sp.sec, "csc": sp.csc, "cot": sp.cot,
            "asin": sp.asin, "acos": sp.acos, "atan": sp.atan,
            "sqrt": sp.sqrt, "log": sp.log, "ln": sp.log, "exp": sp.exp, "Abs": sp.Abs
        }
        local_syms["oo"] = sp.oo

        s_ineq = str(ineq_raw).strip()
        s_ineq = s_ineq.replace("\\geq", ">=").replace("\\ge", ">=").replace("≥", ">=")
        s_ineq = s_ineq.replace("\\leq", "<=").replace("\\le", "<=").replace("≤", "<=")
        s_ineq = s_ineq.replace("\u2212", "-")
        # Convert |expr| -> Abs(expr)
        s_ineq = re.sub(r"\\left\|([^|]+)\\right\|", r"Abs(\1)", s_ineq)
        s_ineq = re.sub(r"\|([^|]+)\|", r"Abs(\1)", s_ineq)

        op_match = re.search(r"(<=|>=|<|>)", s_ineq)
        if not op_match:
            return {"verified": False, "status": "UNKNOWN", "reason": f"No inequality operator found in {ineq_raw}"}
        op_str = op_match.group(1)
        lhs_raw = s_ineq[:op_match.start()].strip()
        rhs_raw = s_ineq[op_match.end():].strip()

        lhs_expr = safe_sympify(_normalize_math_expr(lhs_raw, use_real_domain=True), locals=local_syms)
        rhs_expr = safe_sympify(_normalize_math_expr(rhs_raw, use_real_domain=True), locals=local_syms)

        # Collect denominator poles so they are ALWAYS excluded from the real solution set
        pole_set = sp.EmptySet
        for expr_side in (lhs_expr, rhs_expr):
            for sub in sp.preorder_traversal(expr_side):
                if isinstance(sub, sp.Pow) and sub.exp.is_Number and sub.exp < 0:
                    try:
                        ps = sp.solveset(sp.Eq(sub.base, 0), var, domain=sp.S.Reals)
                        if isinstance(ps, (sp.FiniteSet, sp.Interval, sp.Union)):
                            pole_set = sp.Union(pole_set, ps)
                    except Exception:
                        pass

        rel_map = {"<": sp.Lt, "<=": sp.Le, ">": sp.Gt, ">=": sp.Ge}
        rel_obj = rel_map[op_str](lhs_expr, rhs_expr)

        if rel_obj.has(sp.Abs):
            true_set = sp.reduce_abs_inequality(lhs_expr - rhs_expr, op_str, var).as_set()
        else:
            true_set = sp.solve_univariate_inequality(rel_obj, var, relational=False, domain=sp.S.Reals)

        if pole_set is not sp.EmptySet:
            true_set = sp.Complement(true_set, pole_set)

        proposed_set = _parse_real_solution_set(proposed_raw, var, local_syms)
        sym_diff = sp.SymmetricDifference(true_set, proposed_set)

        if sym_diff == sp.EmptySet:
            return {
                "verified": True,
                "status": "VERIFIED",
                "true_solution_set": str(true_set),
                "true_solution_latex": sp.latex(true_set),
                "details": f"Inequality solution set verified exactly: {true_set}."
            }

        # Check if proposed_set mistakenly included a pole endpoint!
        if pole_set is not sp.EmptySet:
            pole_violation = sp.Intersection(proposed_set, pole_set)
            if pole_violation != sp.EmptySet:
                return {
                    "verified": False,
                    "status": "DOMAIN_ENDPOINT_VIOLATION",
                    "error_type": "DOMAIN_ENDPOINT_VIOLATION",
                    "violated_poles": str(pole_violation),
                    "true_solution_set": str(true_set),
                    "true_solution_latex": sp.latex(true_set),
                    "details": f"Proposed solution set includes excluded pole(s) {pole_violation}. Exact solution set is {true_set}."
                }

        # Check if discrepancy is purely finite endpoint inclusivity (open vs closed brackets)
        if isinstance(sym_diff, sp.FiniteSet):
            return {
                "verified": False,
                "status": "INCORRECT_INEQUALITY_ENDPOINTS",
                "error_type": "INCORRECT_INEQUALITY_ENDPOINTS",
                "endpoint_discrepancy": str(sym_diff),
                "true_solution_set": str(true_set),
                "true_solution_latex": sp.latex(true_set),
                "details": f"Endpoint inclusivity error at {sym_diff}. Exact solution set is {true_set}."
            }

        return {
            "verified": False,
            "status": "INCORRECT_INEQUALITY_SOLUTION",
            "error_type": "INCORRECT_INEQUALITY_SOLUTION",
            "true_solution_set": str(true_set),
            "true_solution_latex": sp.latex(true_set),
            "details": f"Proposed solution set {proposed_set} differs from exact real solution set {true_set}."
        }
    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}

