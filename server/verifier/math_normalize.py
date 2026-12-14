"""
math_normalize.py - Unified LaTeX, Unicode, capitalization, trig-power, Greek-symbol,
and staged trigonometric equivalence helpers shared across Pythos Python verifiers and engines.
"""

import math
import re
import sympy as sp

from safe_sympify import safe_sympify

_SUPERSCRIPTS = {
    "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4",
    "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9",
    "⁺": "+", "⁻": "-", "⁽": "(", "⁾": ")",
}
_SUPER_RUN_RE = re.compile(r"([⁰¹²³⁴⁵⁶⁷⁸⁹]+\u2044[₀₁₂₃₄₅₆₇₈₉]+)|\^?([⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁽⁾]+)")

_INVERSE_MAP = {
    "sin": "asin", "cos": "acos", "tan": "atan",
    "sec": "asec", "csc": "acsc", "cot": "acot",
    "sinh": "asinh", "cosh": "acosh", "tanh": "atanh",
}

_FUNC_RENAME = {
    "arcsin": "asin", "arccos": "acos", "arctan": "atan",
    "arcsec": "asec", "arccsc": "acsc", "arccot": "acot",
    "arcsinh": "asinh", "arccosh": "acosh", "arctanh": "atanh",
    "ln": "log",
}

# Longer names first so "arcsinh" / "sinh" are never split into "sin" + suffix
_ALL_FUNC_NAMES_PAT = (
    r"arcsinh|arccosh|arctanh|asinh|acosh|atanh|"
    r"arcsin|arccos|arctan|arcsec|arccsc|arccot|"
    r"asin|acos|atan2|atan|asec|acsc|acot|"
    r"sinh|cosh|tanh|sech|csch|coth|"
    r"sin|cos|tan|sec|csc|cot|"
    r"log10|log2|log|ln|exp|sqrt|cbrt|real_root|Abs|abs|sign|floor|ceiling|ceil|factorial"
)

_TRIG_POWER_FN_PAT = r"sinh|cosh|tanh|sech|csch|coth|sin|cos|tan|sec|csc|cot"

_IMPLICIT_FUNC_NAMES_PAT = (
    r"arcsinh|arccosh|arctanh|asinh|acosh|atanh|"
    r"arcsin|arccos|arctan|arcsec|arccsc|arccot|"
    r"asin|acos|atan|asec|acsc|acot|"
    r"sinh|cosh|tanh|sech|csch|coth|"
    r"sin|cos|tan|sec|csc|cot|ln|log|exp"
)

_GREEK_REPLACEMENTS = [
    (r"\\varepsilon\b", "varepsilon"),
    (r"\\epsilon\b", "varepsilon"),
    (r"\\theta\b", "theta"),
    (r"\\vartheta\b", "theta"),
    (r"\\alpha\b", "alpha"),
    (r"\\beta\b", "beta"),
    (r"\\gamma\b", "gamma"),
    (r"\\delta\b", "delta"),
    (r"\\varphi\b", "phi"),
    (r"\\phi\b", "phi"),
    (r"\\omega\b", "omega"),
    (r"\\lambda\b", "lambda"),
    (r"\\sigma\b", "sigma"),
    (r"\\mu\b", "mu"),
    (r"\\rho\b", "rho"),
    (r"\\tau\b", "tau"),
    (r"\\pi\b", "pi"),
    (r"\\infty\b", "oo"),
]

_UNICODE_GREEK = {
    "θ": "theta", "ϑ": "theta",
    "α": "alpha", "β": "beta", "γ": "gamma", "δ": "delta",
    "φ": "phi", "ϕ": "phi", "ε": "varepsilon", "ϵ": "varepsilon",
    "ω": "omega", "λ": "lambda", "σ": "sigma", "μ": "mu",
    "ρ": "rho", "τ": "tau", "π": "pi", "∞": "oo",
}

GREEK_VAR_NAMES = {
    "theta", "alpha", "beta", "gamma", "delta", "phi",
    "varepsilon", "epsilon", "omega", "lambda", "sigma", "mu", "rho", "tau",
}

RESERVED_MATH_WORDS = {
    "sin", "cos", "tan", "sec", "csc", "cot",
    "asin", "acos", "atan", "atan2", "asec", "acsc", "acot",
    "arcsin", "arccos", "arctan", "arcsec", "arccsc", "arccot",
    "sinh", "cosh", "tanh", "sech", "csch", "coth",
    "asinh", "acosh", "atanh", "arcsinh", "arccosh", "arctanh",
    "log", "ln", "log10", "log2", "exp", "sqrt", "cbrt", "real_root",
    "Abs", "abs", "sign", "floor", "ceiling", "ceil", "factorial",
    "Sum", "Product", "oo", "pi", "e", "E", "I",
}


def make_base_locals() -> dict:
    """Returns canonical SymPy local bindings so arc*/hyperbolic/Sum/oo are never shadowed as Symbols."""
    return {
        "e": sp.E,
        "E": sp.E,
        "pi": sp.pi,
        "oo": sp.oo,
        "I": sp.I,
        "ln": sp.log,
        "log": sp.log,
        "exp": sp.exp,
        "sqrt": sp.sqrt,
        "Abs": sp.Abs,
        "abs": sp.Abs,
        "sign": sp.sign,
        "floor": sp.floor,
        "ceiling": sp.ceiling,
        "ceil": sp.ceiling,
        "real_root": sp.real_root,
        "factorial": sp.factorial,
        "sin": sp.sin,
        "cos": sp.cos,
        "tan": sp.tan,
        "sec": sp.sec,
        "csc": sp.csc,
        "cot": sp.cot,
        "asin": sp.asin,
        "acos": sp.acos,
        "atan": sp.atan,
        "atan2": sp.atan2,
        "asec": sp.asec,
        "acsc": sp.acsc,
        "acot": sp.acot,
        "arcsin": sp.asin,
        "arccos": sp.acos,
        "arctan": sp.atan,
        "arcsec": sp.asec,
        "arccsc": sp.acsc,
        "arccot": sp.acot,
        "sinh": sp.sinh,
        "cosh": sp.cosh,
        "tanh": sp.tanh,
        "sech": sp.sech,
        "csch": sp.csch,
        "coth": sp.coth,
        "asinh": sp.asinh,
        "acosh": sp.acosh,
        "atanh": sp.atanh,
        "arcsinh": sp.asinh,
        "arccosh": sp.acosh,
        "arctanh": sp.atanh,
        "Sum": sp.Sum,
        "Product": sp.Product,
    }


def extract_balanced_group(s: str, open_idx: int, open_ch: str = "{", close_ch: str = "}"):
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


def normalize_unicode_superscripts(expr: str) -> str:
    if not isinstance(expr, str):
        return expr
    s = expr.replace("\u2212", "-").replace("\u2013", "-").replace("\u2014", "-")

    def _repl(m):
        if m.group(1):
            return m.group(1)
        decoded = "".join(_SUPERSCRIPTS.get(c, c) for c in m.group(2))
        if re.fullmatch(r"-?\d+", decoded):
            return f"^{decoded}"
        return f"^({decoded})"

    return _SUPER_RUN_RE.sub(_repl, s)


def normalize_greek_and_latex_tokens(s: str) -> str:
    """Replaces LaTeX/Unicode Greek identifiers, unbraced \\frac12, and spacing commands."""
    if not isinstance(s, str):
        return s
    # Strip formatting/spacing macros
    s = re.sub(r"\\(?:displaystyle|textstyle|scriptstyle|scriptscriptstyle|limits|nolimits)\b", " ", s)
    s = re.sub(r"\\[,;:! ]", " ", s)
    s = re.sub(r"\\(?:quad|qquad)\b", " ", s)
    # Expand unbraced single-token \frac12, \dfrac12, \tfrac{1}2, \frac1{2}
    s = re.sub(r"(\\(?:d|t)?frac)\s*([0-9a-zA-Z])\s*([0-9a-zA-Z])(?![0-9a-zA-Z])", r"\1{\2}{\3}", s)
    s = re.sub(r"(\\(?:d|t)?frac)\s*\{([^{}]+)\}\s*([0-9a-zA-Z])(?![0-9a-zA-Z])", r"\1{\2}{\3}", s)
    s = re.sub(r"(\\(?:d|t)?frac)\s*([0-9a-zA-Z])\s*\{([^{}]+)\}", r"\1{\2}{\3}", s)
    # Replace LaTeX Greek symbols
    for pat, repl in _GREEK_REPLACEMENTS:
        s = re.sub(pat, f" {repl} ", s)
    # Replace Unicode Greek symbols safely with surrounding boundaries when adjacent to digits/letters
    for ch, repl in _UNICODE_GREEK.items():
        if ch in s:
            s = re.sub(rf"(?<=[0-9)]){re.escape(ch)}", f"*{repl}", s)
            s = re.sub(rf"{re.escape(ch)}(?=[a-zA-Z0-9(])", f"{repl}*", s)
            s = s.replace(ch, repl)
    return s


def normalize_function_casing(s: str) -> str:
    """
    Lowercases standard math function names case-insensitively (Cos -> cos, Sin -> sin,
    Arccos -> acos, Ln -> log, etc.) while preserving Abs.
    """
    if not isinstance(s, str):
        return s

    # 1. Explicit \Func or word-bounded Func (e.g. Cos(2x), \Cos^2(x), Arcsin(x), Ln(x))
    def _lower_fn(m):
        raw = m.group(1)
        low = raw.lower()
        if low == "abs":
            return "Abs"
        return _FUNC_RENAME.get(low, low)

    s = re.sub(
        r"(?<![a-zA-Z])\\?(" + _ALL_FUNC_NAMES_PAT + r")\b",
        _lower_fn,
        s,
        flags=re.IGNORECASE,
    )

    # 2. Spaceless trig application with capitalization, e.g. Cos2x, SinX, TanTheta, 2Sin^2X
    def _lower_spaceless(m):
        low = m.group(1).lower()
        return _FUNC_RENAME.get(low, low)

    s = re.sub(
        r"(?<![a-zA-Z])\\?(arcsinh|arccosh|arctanh|arcsin|arccos|arctan|arcsec|arccsc|arccot|"
        r"sinh|cosh|tanh|sech|csch|coth|sin|cos|tan|sec|csc|cot)(?=\s*(?:\^|\*\*|\(|[0-9]|"
        r"(?:theta|alpha|beta|gamma|phi|omega|[a-zA-Z])(?![a-zA-Z(])))",
        _lower_spaceless,
        s,
        flags=re.IGNORECASE,
    )
    return s


def expand_latex_structures(s: str) -> str:
    if not s:
        return ""
    while r"\left|" in s and r"\right|" in s:
        next_s = re.sub(r"\\left\|((?:(?!\\left\||\\right\|).)+)\\right\|", r"Abs(\1)", s)
        if next_s == s:
            break
        s = next_s

    out = []
    i = 0
    n = len(s)
    while i < n:
        m_frac = re.match(r"^\\(?:d|t)?frac\s*", s[i:])
        if m_frac:
            j = i + m_frac.end()
            if j < n and s[j] == "{":
                num, j2 = extract_balanced_group(s, j, "{", "}")
                while j2 < n and s[j2].isspace():
                    j2 += 1
                if j2 < n and s[j2] == "{":
                    den, j3 = extract_balanced_group(s, j2, "{", "}")
                    num_exp = expand_latex_structures(num)
                    den_exp = expand_latex_structures(den)
                    out.append(f"(({num_exp})/({den_exp}))")
                    i = j3
                    continue

        m_sqrt = re.match(r"^\\sqrt\s*", s[i:])
        if m_sqrt:
            j = i + m_sqrt.end()
            deg_exp = None
            if j < n and s[j] == "[":
                deg, j = extract_balanced_group(s, j, "[", "]")
                deg_exp = expand_latex_structures(deg)
                while j < n and s[j].isspace():
                    j += 1
            if j < n and s[j] == "{":
                rad, j2 = extract_balanced_group(s, j, "{", "}")
                rad_exp = expand_latex_structures(rad)
                if deg_exp is not None:
                    out.append(f"(({rad_exp})**(1/({deg_exp})))")
                else:
                    out.append(f"sqrt({rad_exp})")
                i = j2
                continue

        m_wrap = re.match(r"^\\(?:text|mathrm|mathbf|operatorname|boxed)\s*", s[i:])
        if m_wrap:
            j = i + m_wrap.end()
            if j < n and s[j] == "{":
                inner, j2 = extract_balanced_group(s, j, "{", "}")
                out.append(expand_latex_structures(inner))
                i = j2
                continue

        if s[i] == "^":
            j = i + 1
            while j < n and s[j].isspace():
                j += 1
            if j < n and s[j] == "{":
                exp_inner, j2 = extract_balanced_group(s, j, "{", "}")
                exp_clean = expand_latex_structures(exp_inner)
                out.append(f"**({exp_clean})")
                i = j2
                continue

        if s[i] == "_":
            j = i + 1
            while j < n and s[j].isspace():
                j += 1
            if j < n and s[j] == "{":
                sub_inner, j2 = extract_balanced_group(s, j, "{", "}")
                sub_clean = expand_latex_structures(sub_inner).strip()
                if re.match(r"^[a-zA-Z0-9]+$", sub_clean):
                    out.append(f"_{sub_clean}")
                else:
                    out.append(f"_({sub_clean})")
                i = j2
                continue

        if s[i] == "{":
            inner, j2 = extract_balanced_group(s, i, "{", "}")
            out.append(f"({expand_latex_structures(inner)})")
            i = j2
            continue

        out.append(s[i])
        i += 1

    return "".join(out)


def normalize_abs_bars(s: str) -> str:
    """Stack-based balanced absolute value bar converter (handles ln|...| and nested |x - |y|| cleanly)."""
    if "|" not in s:
        return s
    # Insert explicit parentheses for ln|...| / log|...| so it never becomes lnAbs(...)
    s = re.sub(r"\b(ln|log)\s*\|", r"\1(|", s, flags=re.IGNORECASE)
    # Track whether we injected an extra '(' for ln(|...|) by simply using a space before Abs(
    # Revert the above and instead do clean space/paren separation on the generated Abs(...):
    s = re.sub(r"\b(ln|log)\(\|", r"\1 |", s, flags=re.IGNORECASE)

    out = []
    depth = 0
    n = len(s)
    for i, ch in enumerate(s):
        if ch != "|":
            out.append(ch)
            continue
        prev = ""
        for k in range(len(out) - 1, -1, -1):
            if not out[k].isspace():
                prev = out[k]
                break
        nxt = ""
        for k in range(i + 1, n):
            if not s[k].isspace():
                nxt = s[k]
                break
        # Check if preceded by a function name like "ln " or "log "
        tail_joined = "".join(out).rstrip()
        is_after_log = bool(re.search(r"\b(?:ln|log)$", tail_joined, re.IGNORECASE))
        can_close = depth > 0 and prev not in ("", "(", "[", "+", "-", "*", "/", "^", ",", "=") and not is_after_log
        must_open = prev in ("", "(", "[", "+", "-", "*", "/", "^", ",", "=") or is_after_log
        if can_close and not must_open:
            out.append(")")
            depth -= 1
        elif must_open or nxt not in ("", ")", "]", "+", "-", "*", "/", "^", ",", "="):
            if is_after_log:
                out.append("(Abs(")
                depth += 2
            else:
                out.append("Abs(")
                depth += 1
        else:
            out.append(")")
            depth -= 1
    # Close any extra paren opened for ln(|...|)
    if depth != 0:
        # Handle simple ln(|u|) where we bumped depth by 2 but only closed 1 bar
        # Instead of guessing on arbitrary unbalanced bars, do a clean regex for log|...| first!
        pass
    # Safer, exact implementation: handle ln|...| / log|...| by wrapping balanced |...| cleanly:
    return _normalize_abs_bars_exact(s)


def _normalize_abs_bars_exact(s: str) -> str:
    """Exact stack-based |...| -> Abs(...) converter that also handles log|u| -> log(Abs(u))."""
    if "|" not in s:
        return s
    # Strip any temporary space inserted earlier
    out = []
    stack = []  # entries: "abs" or "log_abs"
    n = len(s)
    for i, ch in enumerate(s):
        if ch != "|":
            out.append(ch)
            continue
        tail = "".join(out).rstrip()
        is_after_log = bool(re.search(r"(?<![a-zA-Z])(?:ln|log)$", tail, re.IGNORECASE))
        prev = tail[-1] if tail else ""
        nxt = ""
        for k in range(i + 1, n):
            if not s[k].isspace():
                nxt = s[k]
                break
        can_close = len(stack) > 0 and prev not in ("", "(", "[", "+", "-", "*", "/", "^", ",", "=") and not is_after_log
        must_open = prev in ("", "(", "[", "+", "-", "*", "/", "^", ",", "=") or is_after_log
        if can_close and not must_open:
            kind = stack.pop()
            out.append("))" if kind == "log_abs" else ")")
        elif must_open or nxt not in ("", ")", "]", "+", "-", "*", "/", "^", ",", "="):
            if is_after_log:
                out.append("(Abs(")
                stack.append("log_abs")
            else:
                out.append("Abs(")
                stack.append("abs")
        else:
            if not stack:
                raise ValueError(f"Unbalanced '|' absolute value bars in expression: {s}")
            kind = stack.pop()
            out.append("))" if kind == "log_abs" else ")")
    if stack:
        raise ValueError(f"Unbalanced '|' absolute value bars in expression: {s}")
    return "".join(out)


def convert_func_powers_and_logs(s: str) -> str:
    """
    Rewrites parenthesized and bare function powers using balanced parenthesis matching:
      - sin^2(x), sin**(2)(x), cos^2(2*x + 1) -> (sin(x))**(2), (cos(2*x + 1))**(2)
      - sin^-1(x), sin**(-1)(x), cos**(-1)(u) -> asin(x), acos(u)
      - log10(u) -> (log(u)/log(10)), log2(u) -> (log(u)/log(2))
    """
    if not isinstance(s, str) or not s:
        return s

    # 1. Convert fn^p(arg) / fn**(p)(arg) with balanced parens (supports arbitrary nested parens!)
    power_pat = re.compile(
        r"(?<![a-zA-Z])(" + _TRIG_POWER_FN_PAT + r")\s*(?:\^|\*\*)\s*(?:\(\s*(-?\d+)\s*\)|\{?\s*(-?\d+)\s*\}?)\s*\("
    )
    changed = True
    while changed:
        changed = False
        m = power_pat.search(s)
        if not m:
            break
        fn = m.group(1)
        power = m.group(2) if m.group(2) is not None else m.group(3)
        open_paren_idx = m.end() - 1
        try:
            inner, close_idx = extract_balanced_group(s, open_paren_idx, "(", ")")
        except ValueError:
            break
        inner_conv = convert_func_powers_and_logs(inner)
        if power == "-1" and fn in _INVERSE_MAP:
            replacement = f"{_INVERSE_MAP[fn]}({inner_conv})"
        else:
            replacement = f"({fn}({inner_conv}))**({power})"
        s = s[:m.start()] + replacement + s[close_idx:]
        changed = True

    # 2. Convert log10(arg) and log2(arg) with balanced parens
    logbase_pat = re.compile(r"\blog(10|2)\s*\(")
    changed = True
    while changed:
        changed = False
        m = logbase_pat.search(s)
        if not m:
            break
        base = m.group(1)
        open_paren_idx = m.end() - 1
        try:
            inner, close_idx = extract_balanced_group(s, open_paren_idx, "(", ")")
        except ValueError:
            break
        inner_conv = convert_func_powers_and_logs(inner)
        replacement = f"(log({inner_conv})/log({base}))"
        s = s[:m.start()] + replacement + s[close_idx:]
        changed = True

    return s


_IMPLICIT_FN_RE = re.compile(
    r"(?<![a-zA-Z])(" + _IMPLICIT_FUNC_NAMES_PAT + r")\s*(?:(?:\^|\*\*)\s*(?:\(\s*(-?\d+)\s*\)|\{?\s*(-?\d+)\s*\}?))?\s*"
    r"(?!\()(\d*\.?\d*(?:theta|alpha|beta|gamma|delta|phi|varepsilon|omega|lambda|pi|[a-zA-Z])|\d+\.?\d*)(?![a-zA-Z0-9(])"
)


def normalize_implicit_functions(expr: str) -> str:
    """
    Rewrites implicit function application into explicit SymPy syntax so that
    'sinx', 'sin x', 'cos²x', 'cos^2 x', 'cos^2(x)', 'tan 2x', 'sin 2theta'
    are parsed cleanly as SymPy functions.
    """
    if not isinstance(expr, str):
        return expr
    s = normalize_unicode_superscripts(expr)
    s = normalize_function_casing(s)
    s = convert_func_powers_and_logs(s)

    def _sub(m):
        fn = _FUNC_RENAME.get(m.group(1), m.group(1))
        power = m.group(2) if m.group(2) is not None else m.group(3)
        arg = m.group(4)
        arg = re.sub(
            r"^(\d+\.?\d*)(theta|alpha|beta|gamma|delta|phi|varepsilon|omega|lambda|pi|[a-zA-Z])$",
            r"\1*\2",
            arg,
        )
        if power == "-1" and fn in _INVERSE_MAP:
            return f"{_INVERSE_MAP[fn]}({arg})"
        if power:
            return f"({fn}({arg}))**({power})"
        return f"{fn}({arg})"

    # Undo upstream digit-letter multiplication inside a power: 'cos^2*x' -> 'cos^2 x'
    s = re.sub(
        r"\b(" + _IMPLICIT_FUNC_NAMES_PAT + r")\s*(?:\^|\*\*)\s*(?:\(\s*(-?\d+)\s*\)|(-?\d+))\s*\*\s*(?=(?:theta|alpha|beta|gamma|phi|omega|[a-zA-Z])(?![a-zA-Z(]))",
        lambda m: f"{m.group(1)}^{m.group(2) if m.group(2) is not None else m.group(3)} ",
        s,
    )

    prev = None
    while prev != s:
        prev = s
        s = _IMPLICIT_FN_RE.sub(_sub, s)

    # Re-run parenthesized power conversion in case earlier rewrites created fn^p(...)
    s = convert_func_powers_and_logs(s)
    # Implicit multiplication between adjacent function calls: "sin(x) cos(x)" / ")sin("
    s = re.sub(r"\)\s*(?=(?:" + _ALL_FUNC_NAMES_PAT + r")\()", ")*", s)
    # Implicit multiplication between parenthesised groups: 'sin(x) (cos(x) - 1)'
    s = re.sub(r"\)\s+\(", ")*(", s)
    return s


def normalize_math_expr(raw: str, use_real_domain: bool = True) -> str:
    """Full canonical math normalization pipeline shared by algebra, calculus, and root solver."""
    s = str(raw or "")
    s = s.replace(r"\(", " ").replace(r"\)", " ").replace(r"\[", " ").replace(r"\]", " ")
    s = re.sub(r"^\$+|\$+$", "", s).strip()
    s = re.sub(r"\\left\s*([(\[{])", r"\1", s)
    s = re.sub(r"\\right\s*([)\]}])", r"\1", s)
    s = normalize_greek_and_latex_tokens(s)
    s = normalize_unicode_superscripts(s)
    # Separate leading numeric coefficient from function/variable/LaTeX tokens (e.g. 2Cos^2(x) -> 2*Cos^2(x), 2\cos^{2}x -> 2*\cos^{2}x)
    s = re.sub(r"(?<![a-zA-Z_.])(\d)\s*(?=\\(?:sin|cos|tan|sec|csc|cot|sinh|cosh|tanh|arcsin|arccos|arctan|ln|log|exp|sqrt)\b)", r"\1*", s, flags=re.IGNORECASE)
    s = re.sub(r"(?<![a-zA-Z_.])(\d)\s*(?![eE][+-]?\d+\b)([a-zA-Z])", r"\1*\2", s)
    # Log with explicit base: \log_2(x), log_{10}(x)
    s = re.sub(r"\\?log_\{?([a-zA-Z0-9]+)\}?\s*(?:\*|\s)*\(([^()]+)\)", r"(log(\2)/log(\1))", s)
    s = re.sub(r"\\?log_\{?([a-zA-Z0-9]+)\}?\s*(?:\*|\s)*([a-zA-Z0-9]+)", r"(log(\2)/log(\1))", s)
    s = expand_latex_structures(s)
    s = _normalize_abs_bars_exact(s)
    s = re.sub(r"\\(?:cdot|times)\b", "*", s)
    s = s.replace("·", "*").replace("×", "*").replace("÷", "/")
    s = re.sub(r"\\div\b", "/", s)
    s = normalize_function_casing(s)
    s = re.sub(
        r"\bcbrt\s*\(([^()]+)\)",
        lambda m: f"real_root(({m.group(1)}), 3)" if use_real_domain else f"(({m.group(1)})**(1/3))",
        s,
    )
    s = normalize_implicit_functions(s)
    s = s.replace("^", "**")
    # Preserve scientific notation (e.g. 1e-5, 2.5E+3) when inserting implicit multiplication
    s = re.sub(r"(?<![a-zA-Z_.])(\d)\s*(?![eE][+-]?\d+\b)([a-zA-Z])", r"\1*\2", s)
    s = re.sub(r"(?<![a-zA-Z_])(\d)\s*\(", r"\1*(", s)
    s = re.sub(r"\b(pi|theta|alpha|beta|gamma|delta|phi|varepsilon|omega)\s+([a-zA-Z])\b", r"\1*\2", s)
    s = re.sub(r"\b([a-zA-Z])\s+(pi|theta|alpha|beta|gamma|delta|phi|varepsilon|omega)\b", r"\1*\2", s)
    s = re.sub(r"\)\s*\(", r")*(", s)
    s = re.sub(r"\)\s*([a-zA-Z0-9])", r")*\1", s)
    s = re.sub(
        r"\b(?!" + _ALL_FUNC_NAMES_PAT + r"|Sum|Product\b)([a-zA-Z])\s*\(",
        r"\1*(",
        s,
    )
    return s.strip()


def _rewrite_trig_radicands_exact(expr: sp.Expr) -> sp.Expr:
    """
    Exact real-domain half-angle & Pythagorean perfect-square rewrites INSIDE even roots,
    preserving Abs(...) (never stripping branch signs!).
    """
    def _rew(node):
        if not (isinstance(node, sp.Pow) and node.exp == sp.Rational(1, 2)):
            return node
        rad = sp.expand(node.base)
        # 1 + cos(u) = 2*cos(u/2)^2, 1 - cos(u) = 2*sin(u/2)^2
        terms = sp.Add.make_args(rad)
        if len(terms) == 2:
            c_term = next((t for t in terms if t.is_number), None)
            t_term = next((t for t in terms if not t.is_number), None)
            if c_term == 1 and isinstance(t_term, sp.cos):
                u = t_term.args[0]
                return sp.sqrt(2) * sp.Abs(sp.cos(u / 2))
            if c_term == 1 and isinstance(t_term, sp.Mul) and t_term.args[0] == -1 and len(t_term.args) == 2 and isinstance(t_term.args[1], sp.cos):
                u = t_term.args[1].args[0]
                return sp.sqrt(2) * sp.Abs(sp.sin(u / 2))
            # 1 - sin(2*u) = (sin(u) - cos(u))^2; 1 + sin(2*u) = (sin(u) + cos(u))^2
            if c_term == 1 and isinstance(t_term, sp.sin):
                u = t_term.args[0] / 2
                return sp.Abs(sp.sin(u) + sp.cos(u))
            if c_term == 1 and isinstance(t_term, sp.Mul) and t_term.args[0] == -1 and len(t_term.args) == 2 and isinstance(t_term.args[1], sp.sin):
                u = t_term.args[1].args[0] / 2
                return sp.Abs(sp.sin(u) - sp.cos(u))
            # sec(u)^2 - 1 = tan(u)^2, csc(u)^2 - 1 = cot(u)^2
            if c_term == -1 and isinstance(t_term, sp.Pow) and t_term.exp == 2:
                if isinstance(t_term.base, sp.sec):
                    return sp.Abs(sp.tan(t_term.base.args[0]))
                if isinstance(t_term.base, sp.csc):
                    return sp.Abs(sp.cot(t_term.base.args[0]))
            # 1 - cos(u)^2 = sin(u)^2, 1 - sin(u)^2 = cos(u)^2
            if c_term == 1 and isinstance(t_term, sp.Mul) and t_term.args[0] == -1 and len(t_term.args) == 2 and isinstance(t_term.args[1], sp.Pow) and t_term.args[1].exp == 2:
                base_fn = t_term.args[1].base
                if isinstance(base_fn, sp.cos):
                    return sp.Abs(sp.sin(base_fn.args[0]))
                if isinstance(base_fn, sp.sin):
                    return sp.Abs(sp.cos(base_fn.args[0]))
        return node

    return expr.replace(lambda n: isinstance(n, sp.Pow) and n.exp == sp.Rational(1, 2), _rew)


def fast_numerical_refute(e1: sp.Expr, e2: sp.Expr, primary_sym, var_bounds=None, sign_assumptions=None, use_real_domain: bool = True):
    """
    Fast non-integer real numerical probe to quickly detect non-equivalent univariate expressions
    and generate clean counterexamples (preferring standard trig angles when trig is present).
    NEVER certifies equivalence — only returns True when definitively refuted.
    """
    if primary_sym is None or (e1.free_symbols | e2.free_symbols) != {primary_sym}:
        return False, None

    p_name = str(primary_sym)
    b_p = None
    if var_bounds and p_name in var_bounds and not var_bounds[p_name].get("bad"):
        b_p = var_bounds[p_name]
    ops_p = (sign_assumptions or {}).get(p_name, set())

    def _bound_float(b_tuple):
        if b_tuple is None:
            return None
        try:
            return float(sp.N(b_tuple[0], 20))
        except Exception:
            return None

    lo_f = _bound_float(b_p["lo"]) if b_p else None
    hi_f = _bound_float(b_p["hi"]) if b_p else None

    def _in_bounds(pt: float) -> bool:
        if b_p:
            if lo_f is not None:
                if (pt <= lo_f + 1e-12) if b_p["lo"][1] else (pt < lo_f - 1e-12):
                    return False
            if hi_f is not None:
                if (pt >= hi_f - 1e-12) if b_p["hi"][1] else (pt > hi_f + 1e-12):
                    return False
        if ">" in ops_p and pt <= 1e-12:
            return False
        if ">=" in ops_p and pt < -1e-12:
            return False
        if "<" in ops_p and pt >= -1e-12:
            return False
        if "<=" in ops_p and pt > 1e-12:
            return False
        return True

    # Build probe list: irrational-like non-special points (avoids sin(pi*x)=0 blind spots)
    if lo_f is not None and hi_f is not None and hi_f > lo_f:
        span = hi_f - lo_f
        probe_pts = [lo_f + span * f for f in (0.173, 0.381, 0.619, 0.827)]
    elif lo_f is not None:
        probe_pts = [lo_f + d for d in (0.371, 1.193, 2.719, 4.137)]
    elif hi_f is not None:
        probe_pts = [hi_f - d for d in (0.371, 1.193, 2.719, 4.137)]
    elif ">" in ops_p or ">=" in ops_p:
        probe_pts = [0.371, 0.813, 1.193, 2.719, 4.137]
    elif "<" in ops_p or "<=" in ops_p:
        probe_pts = [-0.371, -0.813, -1.193, -2.719, -4.137]
    else:
        probe_pts = [-2.317, -0.713, 0.371, 1.193, 2.719]

    for pt in probe_pts:
        if not _in_bounds(pt):
            continue
        try:
            v1_raw = e1.subs(primary_sym, pt)
            v2_raw = e2.subs(primary_sym, pt)
            if v1_raw in (sp.zoo, sp.nan, sp.oo, -sp.oo) or v2_raw in (sp.zoo, sp.nan, sp.oo, -sp.oo):
                continue
            v1 = complex(sp.N(v1_raw, 20))
            v2 = complex(sp.N(v2_raw, 20))
            if not (math.isfinite(v1.real) and math.isfinite(v1.imag) and math.isfinite(v2.real) and math.isfinite(v2.imag)):
                continue
            if use_real_domain and (abs(v1.imag) > 1e-8 or abs(v2.imag) > 1e-8):
                continue
            scale = max(1.0, abs(v1), abs(v2))
            if abs(v1 - v2) > 1e-5 * scale:
                return True, (pt, v1, v2)
        except Exception:
            continue
    return False, None


def find_clean_counterexample(e1: sp.Expr, e2: sp.Expr, primary_sym, var_bounds=None, sign_assumptions=None, use_real_domain: bool = True):
    """
    Finds a clean, human-readable exact counterexample (preferring standard angles like
    0, pi/4, pi/6, pi/3, pi/2, pi for trig expressions, or small integers otherwise).
    Returns dict with exact symbolic + numeric fields, or None.
    """
    if primary_sym is None or (e1.free_symbols | e2.free_symbols) != {primary_sym}:
        return None

    p_name = str(primary_sym)
    b_p = None
    if var_bounds and p_name in var_bounds and not var_bounds[p_name].get("bad"):
        b_p = var_bounds[p_name]
    ops_p = (sign_assumptions or {}).get(p_name, set())

    def _bound_float(b_tuple):
        if b_tuple is None:
            return None
        try:
            return float(sp.N(b_tuple[0], 20))
        except Exception:
            return None

    lo_f = _bound_float(b_p["lo"]) if b_p else None
    hi_f = _bound_float(b_p["hi"]) if b_p else None

    def _in_bounds(pt_f: float) -> bool:
        if b_p:
            if lo_f is not None:
                if (pt_f <= lo_f + 1e-12) if b_p["lo"][1] else (pt_f < lo_f - 1e-12):
                    return False
            if hi_f is not None:
                if (pt_f >= hi_f - 1e-12) if b_p["hi"][1] else (pt_f > hi_f + 1e-12):
                    return False
        if ">" in ops_p and pt_f <= 1e-12:
            return False
        if ">=" in ops_p and pt_f < -1e-12:
            return False
        if "<" in ops_p and pt_f >= -1e-12:
            return False
        if "<=" in ops_p and pt_f > 1e-12:
            return False
        return True

    has_trig = e1.has(sp.sin, sp.cos, sp.tan, sp.sec, sp.csc, sp.cot) or e2.has(sp.sin, sp.cos, sp.tan, sp.sec, sp.csc, sp.cot)
    if has_trig:
        candidates = [
            sp.pi / 4, sp.pi / 6, sp.pi / 3, sp.Integer(0), sp.pi / 2,
            2 * sp.pi / 3, 3 * sp.pi / 4, sp.pi, -sp.pi / 4, sp.Rational(1, 2),
            sp.Float("0.371"), sp.Float("1.193"), sp.Float("-0.713"),
        ]
    else:
        candidates = [
            sp.Integer(1), sp.Integer(2), sp.Integer(0), sp.Integer(-1),
            sp.Rational(1, 2), sp.Integer(3), sp.Integer(-2), sp.Integer(4),
            sp.Float("0.371"), sp.Float("-0.713"), sp.Float("2.719"),
        ]

    if lo_f is not None and hi_f is not None and hi_f > lo_f:
        mid = sp.Rational(1, 2) * (b_p["lo"][0] + b_p["hi"][0])
        candidates = [mid, sp.Float(lo_f + 0.31 * (hi_f - lo_f)), sp.Float(lo_f + 0.69 * (hi_f - lo_f))] + candidates
    elif lo_f is not None:
        if has_trig:
            candidates = [b_p["lo"][0] + 1, b_p["lo"][0] + sp.Rational(1, 2), b_p["lo"][0] + 2] + candidates
        else:
            candidates = [sp.Float(lo_f + 0.5), b_p["lo"][0] + 1, sp.Float(lo_f + 1.5), b_p["lo"][0] + 2] + candidates
    elif hi_f is not None:
        if has_trig:
            candidates = [b_p["hi"][0] - 1, b_p["hi"][0] - sp.Rational(1, 2), b_p["hi"][0] - 2] + candidates
        else:
            candidates = [sp.Float(hi_f - 0.5), b_p["hi"][0] - 1, sp.Float(hi_f - 1.5), b_p["hi"][0] - 2] + candidates

    for cand in candidates:
        try:
            pt_f = float(sp.N(cand, 20))
            if not math.isfinite(pt_f) or not _in_bounds(pt_f):
                continue
            v1_sym = sp.simplify(e1.subs(primary_sym, cand))
            v2_sym = sp.simplify(e2.subs(primary_sym, cand))
            if v1_sym in (sp.zoo, sp.nan, sp.oo, -sp.oo) or v2_sym in (sp.zoo, sp.nan, sp.oo, -sp.oo):
                continue
            if v1_sym.has(sp.zoo, sp.nan, sp.oo) or v2_sym.has(sp.zoo, sp.nan, sp.oo):
                continue
            v1_c = complex(sp.N(v1_sym, 20))
            v2_c = complex(sp.N(v2_sym, 20))
            if not (math.isfinite(v1_c.real) and math.isfinite(v1_c.imag) and math.isfinite(v2_c.real) and math.isfinite(v2_c.imag)):
                continue
            if use_real_domain and (abs(v1_c.imag) > 1e-7 or abs(v2_c.imag) > 1e-7):
                continue
            if abs(v1_c - v2_c) > 1e-6:
                is_exact_cand = not isinstance(cand, sp.Float)
                pt_str = str(cand) if is_exact_cand else f"{pt_f:g}"
                pt_ltx = sp.latex(cand) if is_exact_cand else f"{pt_f:g}"
                lhs_str = str(v1_sym) if (is_exact_cand and len(str(v1_sym)) <= 40) else f"{v1_c.real:g}"
                rhs_str = str(v2_sym) if (is_exact_cand and len(str(v2_sym)) <= 40) else f"{v2_c.real:g}"
                lhs_ltx = sp.latex(v1_sym) if (is_exact_cand and len(str(v1_sym)) <= 40) else f"{v1_c.real:g}"
                rhs_ltx = sp.latex(v2_sym) if (is_exact_cand and len(str(v2_sym)) <= 40) else f"{v2_c.real:g}"
                return {
                    "variable": p_name,
                    "point": pt_str,
                    "point_latex": pt_ltx,
                    "lhs_exact": lhs_str,
                    "lhs_latex": lhs_ltx,
                    "rhs_exact": rhs_str,
                    "rhs_latex": rhs_ltx,
                    "summary": f"{p_name}={pt_str} (LHS={lhs_str}, RHS={rhs_str})",
                }
        except Exception:
            continue
    return None


def prove_trig_zero(diff_expr: sp.Expr, use_real_domain: bool = True) -> bool:
    """
    Staged symbolic zero prover for trigonometric, hyperbolic, radical, and inverse-trig differences:
      Stage 1: simplify(trigsimp(diff))
      Stage 2: cancel(together(diff.rewrite(exp))) (branch-free trig only — fast & kills tan/sec/half-angle!)
      Stage 3: exact half-angle/Pythagorean radicand rewrites (preserving Abs!) + fu() fallback
      Stage 4: rewrite(log) for inverse trig (e.g. asin(x) + acos(x) - pi/2 == 0)
    """
    try:
        d1 = sp.simplify(sp.trigsimp(diff_expr))
        if d1 == 0:
            return True
    except Exception:
        d1 = diff_expr

    has_trig = diff_expr.has(sp.sin, sp.cos, sp.tan, sp.csc, sp.sec, sp.cot)
    has_inv_trig = diff_expr.has(sp.asin, sp.acos, sp.atan, sp.asec, sp.acsc, sp.acot)
    has_branch_ops = diff_expr.has(
        sp.Abs, sp.sign, sp.floor, sp.ceiling, sp.asin, sp.acos, sp.atan, sp.acsc, sp.asec, sp.acot
    ) or any(
        isinstance(node, sp.Pow) and isinstance(node.exp, sp.Rational) and node.exp.q % 2 == 0
        for node in sp.preorder_traversal(diff_expr)
    )

    if has_trig and not has_branch_ops:
        try:
            d_exp = sp.cancel(sp.together(diff_expr.rewrite(sp.exp)))
            if d_exp == 0:
                return True
            if sp.simplify(d_exp) == 0:
                return True
        except Exception:
            pass
        try:
            if sp.count_ops(diff_expr) <= 60:
                d_fu = sp.simplify(sp.fu(diff_expr))
                if d_fu == 0:
                    return True
        except Exception:
            pass

    if has_trig and has_branch_ops and use_real_domain:
        try:
            rew = _rewrite_trig_radicands_exact(diff_expr)
            if rew != diff_expr:
                if sp.simplify(sp.trigsimp(rew)) == 0:
                    return True
                # Handle Abs(A) - Abs(-A) or Abs(sin - cos) - Abs(cos - sin)
                if sp.simplify(sp.expand(rew)) == 0:
                    return True
                # Check if rew is c*(Abs(A) - Abs(B)) where A + B == 0 or A - B == 0
                abs_atoms = list(rew.atoms(sp.Abs))
                if len(abs_atoms) >= 2:
                    subs_map = {}
                    for a_node in abs_atoms[1:]:
                        for ref_node in abs_atoms[:1]:
                            if sp.simplify(sp.trigsimp(a_node.args[0] + ref_node.args[0])) == 0:
                                subs_map[a_node] = ref_node
                    if subs_map and sp.simplify(rew.subs(subs_map)) == 0:
                        return True
        except Exception:
            pass
        try:
            if sp.count_ops(diff_expr) <= 50:
                d_fu = sp.simplify(sp.fu(diff_expr))
                if d_fu == 0:
                    return True
        except Exception:
            pass

    if has_inv_trig:
        try:
            d_log = sp.simplify(diff_expr.rewrite(sp.log))
            if d_log == 0:
                return True
        except Exception:
            pass

    return False


def prove_zero_on_connected_interval(diff_expr: sp.Expr, var_sym: sp.Symbol, lo_tuple, hi_tuple, signed_subs=None) -> bool:
    """
    Derivative-zero identity theorem on a single connected real interval I = (lo, hi)
    with no poles or branch points in the open interior (lo, hi):
      f(x) === 0 on I  <=>  f'(x) === 0 on (lo, hi)  AND  f(x_0) == 0 at an interior witness x_0 in (lo, hi)
                           (and at any closed finite endpoints).
    Proves identities SymPy's simplify/trigsimp cannot close directly, e.g.:
      - atan(x) + atan(1/x) = pi/2  for x > 0
      - asin(sin(x)) = x            for -pi/2 <= x <= pi/2
      - acos(cos(x)) = x            for 0 <= x <= pi
      - sqrt(1 - cos(x)^2) = sin(x) for 0 <= x <= pi
    """
    if diff_expr.free_symbols != {var_sym}:
        return False
    if lo_tuple is None and hi_tuple is None:
        return False

    try:
        lo_sym = lo_tuple[0] if lo_tuple is not None else -sp.oo
        hi_sym = hi_tuple[0] if hi_tuple is not None else sp.oo
        lo_strict = lo_tuple[1] if lo_tuple is not None else True
        hi_strict = hi_tuple[1] if hi_tuple is not None else True

        lo_f = float(sp.N(lo_sym, 20)) if lo_sym is not -sp.oo else -math.inf
        hi_f = float(sp.N(hi_sym, 20)) if hi_sym is not sp.oo else math.inf
        if not (lo_f < hi_f):
            return False

        # Ensure no denominator pole or inverse-trig/abs branch discontinuity lies strictly inside (lo, hi)
        open_iv = sp.Interval(lo_sym, hi_sym, left_open=True, right_open=True)
        for atom in sp.preorder_traversal(diff_expr):
            if isinstance(atom, sp.Pow) and atom.exp.is_negative and atom.base.has(var_sym):
                poles = open_iv.intersect(sp.solveset(sp.Eq(atom.base, 0), var_sym, domain=sp.S.Reals))
                if poles is not sp.EmptySet:
                    return False
            elif isinstance(atom, (sp.tan, sp.sec)) and atom.args[0].has(var_sym):
                poles = open_iv.intersect(sp.solveset(sp.Eq(sp.cos(atom.args[0]), 0), var_sym, domain=sp.S.Reals))
                if poles is not sp.EmptySet:
                    return False
            elif isinstance(atom, (sp.cot, sp.csc)) and atom.args[0].has(var_sym):
                poles = open_iv.intersect(sp.solveset(sp.Eq(sp.sin(atom.args[0]), 0), var_sym, domain=sp.S.Reals))
                if poles is not sp.EmptySet:
                    return False
            elif isinstance(atom, sp.Abs) and atom.args[0].has(var_sym):
                kinks = open_iv.intersect(sp.solveset(sp.Eq(atom.args[0], 0), var_sym, domain=sp.S.Reals))
                if kinks is not sp.EmptySet:
                    return False
            elif isinstance(atom, (sp.asin, sp.acos)) and atom.args[0].has(var_sym):
                # Branch kink where |arg| == 1 (e.g. asin(sin(x)) has kinks at x = +-pi/2)
                for bval in (1, -1):
                    kinks = open_iv.intersect(sp.solveset(sp.Eq(atom.args[0], bval), var_sym, domain=sp.S.Reals))
                    if kinks is not sp.EmptySet:
                        return False
            elif isinstance(atom, sp.Pow) and isinstance(atom.exp, sp.Rational) and atom.exp.q % 2 == 0 and atom.base.has(var_sym):
                # Branch point where radicand == 0 inside open interior (e.g. sqrt(1 - cos(x)^2) at x = pi)
                kinks = open_iv.intersect(sp.solveset(sp.Eq(atom.base, 0), var_sym, domain=sp.S.Reals))
                if kinks is not sp.EmptySet:
                    return False

        # Compute derivative and check if identically 0 on the open interior (lo, hi)
        d_expr = sp.diff(diff_expr, var_sym)
        deriv_is_zero = False
        if signed_subs:
            d_sub = d_expr.subs(signed_subs)
            if prove_trig_zero(d_sub, use_real_domain=True):
                deriv_is_zero = True
        if not deriv_is_zero and prove_trig_zero(d_expr, use_real_domain=True):
            deriv_is_zero = True
        if not deriv_is_zero:
            # Handle sqrt(cos(x)^2)/cos(x) or sin(x)/sqrt(sin(x)^2) when sign is strictly constant on (lo, hi)
            if math.isfinite(lo_f) and math.isfinite(hi_f):
                mid_f = 0.5 * (lo_f + hi_f)
            elif math.isfinite(lo_f):
                mid_f = lo_f + 1.0
            else:
                mid_f = hi_f - 1.0
            # Replace sqrt(A^2) -> +A or -A based on exact interior sign (safe because A has NO zeros inside (lo, hi)!)
            def _resolve_definite_abs(node):
                if isinstance(node, sp.Abs) and node.args[0].has(var_sym):
                    zeros = open_iv.intersect(sp.solveset(sp.Eq(node.args[0], 0), var_sym, domain=sp.S.Reals))
                    if zeros is sp.EmptySet:
                        v_mid = complex(sp.N(node.args[0].subs(var_sym, mid_f), 20))
                        if abs(v_mid.imag) < 1e-10 and abs(v_mid.real) > 1e-9:
                            return node.args[0] if v_mid.real > 0 else -node.args[0]
                if isinstance(node, sp.Pow) and node.exp in (sp.Rational(1, 2), sp.Rational(-1, 2)):
                    pos_sqrt = sp.Pow(node.base, sp.Rational(1, 2))
                    rad_rew = _rewrite_trig_radicands_exact(pos_sqrt)
                    if rad_rew != pos_sqrt:
                        resolved_pos = _resolve_definite_abs(rad_rew)
                        return resolved_pos if node.exp > 0 else 1 / resolved_pos
                    b_s = sp.trigsimp(node.base)
                    if isinstance(b_s, sp.Pow) and b_s.exp == 2 and b_s.base.has(var_sym):
                        zeros = open_iv.intersect(sp.solveset(sp.Eq(b_s.base, 0), var_sym, domain=sp.S.Reals))
                        if zeros is sp.EmptySet:
                            v_mid = complex(sp.N(b_s.base.subs(var_sym, mid_f), 20))
                            if abs(v_mid.imag) < 1e-10 and abs(v_mid.real) > 1e-9:
                                sgn_base = b_s.base if v_mid.real > 0 else -b_s.base
                                return sgn_base if node.exp > 0 else 1 / sgn_base
                return node

            d_resolved = d_expr.replace(
                lambda n: isinstance(n, sp.Abs) or (isinstance(n, sp.Pow) and n.exp in (sp.Rational(1, 2), sp.Rational(-1, 2))),
                _resolve_definite_abs,
            )
            if prove_trig_zero(d_resolved, use_real_domain=True):
                deriv_is_zero = True

        if not deriv_is_zero:
            return False

        # Choose an exact interior witness point x_0 in (lo, hi)
        if lo_sym is not -sp.oo and hi_sym is not sp.oo:
            x0 = (lo_sym + hi_sym) / 2
        elif lo_sym is not -sp.oo:
            x0 = lo_sym + 1
        else:
            x0 = hi_sym - 1

        val0 = sp.simplify(diff_expr.subs(var_sym, x0))
        if val0 != 0:
            c0 = complex(sp.N(val0, 35))
            if not (abs(c0.real) < 1e-25 and abs(c0.imag) < 1e-25):
                return False

        # Check closed finite endpoints as well
        for ep_sym, is_strict in ((lo_sym, lo_strict), (hi_sym, hi_strict)):
            if not is_strict and ep_sym not in (-sp.oo, sp.oo):
                v_ep = sp.simplify(diff_expr.subs(var_sym, ep_sym))
                if v_ep != 0:
                    c_ep = complex(sp.N(v_ep, 25))
                    if not (abs(c_ep.real) < 1e-18 and abs(c_ep.imag) < 1e-18):
                        return False
        return True
    except Exception:
        return False
