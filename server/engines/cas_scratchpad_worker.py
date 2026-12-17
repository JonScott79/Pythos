"""
cas_scratchpad_worker.py - Persistent Live Multi-Step CAS Scratchpad Worker (v1.9.17)

Allows Pythos to compute exact symbolic ground truth across inequalities, ODEs,
linear algebra, number theory/combinatorics, Taylor expansions, and implicit
differentiation BEFORE LLM narration — eliminating first-pass algebraic drift.
"""

import sys
import os
import json
import math
import re
from collections import Counter

if sys.platform == "win32" or hasattr(sys.stdin, "reconfigure"):
    try:
        sys.stdin.reconfigure(encoding="utf-8", errors="replace")
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

VERIFIER_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "verifier"))
if VERIFIER_DIR not in sys.path:
    sys.path.insert(0, VERIFIER_DIR)

import sympy as sp
from safe_sympify import safe_sympify, validate_payload_strings, UnsafeMathExpressionError
from math_normalize import normalize_math_expr, make_base_locals
from linalg_verifier import _parse_matrix, _parse_vector


def _run_tool(task: dict) -> dict:
    tool = str(task.get("tool") or "").strip().lower()
    args = task.get("args") or {}

    if tool == "solve_inequality":
        ineq_raw = str(args.get("inequality") or "").strip()
        var_str = str(args.get("variable") or "x").strip()
        var = sp.Symbol(var_str, real=True)
        loc = make_base_locals()
        loc[var_str] = var
        loc["Abs"] = sp.Abs
        s = ineq_raw.replace("\\geq", ">=").replace("\\ge", ">=").replace("≥", ">=")
        s = s.replace("\\leq", "<=").replace("\\le", "<=").replace("≤", "<=").replace("\u2212", "-")
        s = re.sub(r"\\left\|([^|]+)\\right\|", r"Abs(\1)", s)
        s = re.sub(r"\|([^|]+)\|", r"Abs(\1)", s)
        op_m = re.search(r"(<=|>=|<|>)", s)
        if not op_m:
            return {"ok": False, "error": "No inequality operator"}
        op_str = op_m.group(1)
        lhs_e = safe_sympify(normalize_math_expr(s[:op_m.start()].strip(), use_real_domain=True), locals=loc)
        rhs_e = safe_sympify(normalize_math_expr(s[op_m.end():].strip(), use_real_domain=True), locals=loc)
        poles = []
        pole_set = sp.EmptySet
        for side in (lhs_e, rhs_e):
            for sub in sp.preorder_traversal(side):
                if isinstance(sub, sp.Pow) and sub.exp.is_Number and sub.exp < 0:
                    ps = sp.solveset(sp.Eq(sub.base, 0), var, domain=sp.S.Reals)
                    if isinstance(ps, sp.FiniteSet):
                        pole_set = sp.Union(pole_set, ps)
                        poles.extend([str(p) for p in ps])
        rel_map = {"<": sp.Lt, "<=": sp.Le, ">": sp.Gt, ">=": sp.Ge}
        rel_obj = rel_map[op_str](lhs_e, rhs_e)
        if rel_obj.has(sp.Abs):
            sol_set = sp.reduce_abs_inequality(lhs_e - rhs_e, op_str, var).as_set()
        else:
            sol_set = sp.solve_univariate_inequality(rel_obj, var, relational=False, domain=sp.S.Reals)
        if pole_set is not sp.EmptySet:
            sol_set = sp.Complement(sol_set, pole_set)
        return {
            "ok": True,
            "tool": tool,
            "inequality": ineq_raw,
            "solution_set": str(sol_set),
            "solution_latex": sp.latex(sol_set),
            "excluded_poles": sorted(set(poles)),
        }

    if tool == "solve_ode":
        ode_raw = str(args.get("ode") or "").strip()
        dep_var = str(args.get("dependent_var") or "y").strip()
        indep_var = str(args.get("independent_var") or "x").strip()
        ics_raw = args.get("initial_conditions") or []
        x = sp.Symbol(indep_var, real=True)
        y_fn = sp.Function(dep_var)
        s = ode_raw.replace("\u2212", "-")
        s = re.sub(r"\\frac\s*\{\s*d\^2\s*" + re.escape(dep_var) + r"\s*\}\s*\{\s*d\s*" + re.escape(indep_var) + r"\^2\s*\}", "PYTHOSD2Y", s)
        s = re.sub(r"\\frac\s*\{\s*d\s*" + re.escape(dep_var) + r"\s*\}\s*\{\s*d\s*" + re.escape(indep_var) + r"\s*\}", "PYTHOSD1Y", s)
        s = re.sub(rf"\bd\^2{re.escape(dep_var)}\s*/\s*d{re.escape(indep_var)}\^2\b", "PYTHOSD2Y", s)
        s = re.sub(rf"\bd{re.escape(dep_var)}\s*/\s*d{re.escape(indep_var)}\b", "PYTHOSD1Y", s)
        s = re.sub(rf"\b{re.escape(dep_var)}''(?:\(\s*{re.escape(indep_var)}\s*\))?", "PYTHOSD2Y", s)
        s = re.sub(rf"\b{re.escape(dep_var)}'(?:\(\s*{re.escape(indep_var)}\s*\))?", "PYTHOSD1Y", s)
        s = re.sub(rf"\b{re.escape(dep_var)}\(\s*{re.escape(indep_var)}\s*\)", "PYTHOSY0", s)
        s = re.sub(rf"(?<![a-zA-Z_]){re.escape(dep_var)}(?![a-zA-Z_0-9])", "PYTHOSY0", s)
        s = re.sub(r"(\d)\s*(PYTHOS(?:Y0|D[12]Y))", r"\1*\2", s)
        lhs_s, rhs_s = s.split("=", 1)
        loc = make_base_locals()
        loc[indep_var] = x
        loc["PYTHOSY0"] = y_fn(x)
        loc["PYTHOSD1Y"] = sp.Derivative(y_fn(x), x)
        loc["PYTHOSD2Y"] = sp.Derivative(y_fn(x), x, 2)
        lhs_e = safe_sympify(normalize_math_expr(lhs_s.strip(), use_real_domain=True), locals=loc)
        rhs_e = safe_sympify(normalize_math_expr(rhs_s.strip(), use_real_domain=True), locals=loc)
        ode_eq = sp.Eq(lhs_e, rhs_e)
        ics_dict = {}
        for ic in ics_raw:
            m = re.match(rf"^{re.escape(dep_var)}('{{0,1}})\s*\(\s*([^)]+)\s*\)\s*=\s*(.+)$", str(ic).strip())
            if m:
                primes, pt_s, val_s = m.groups()
                pt_e = safe_sympify(normalize_math_expr(pt_s, use_real_domain=True), locals=make_base_locals())
                val_e = safe_sympify(normalize_math_expr(val_s, use_real_domain=True), locals=make_base_locals())
                if len(primes) == 0:
                    ics_dict[y_fn(pt_e)] = val_e
                else:
                    ics_dict[y_fn(x).diff(x).subs(x, pt_e)] = val_e
        sol = sp.dsolve(ode_eq, y_fn(x), ics=ics_dict if ics_dict else None)
        if isinstance(sol, list):
            sol = sol[0]
        rhs_sol = sp.simplify(sol.rhs)
        return {
            "ok": True,
            "tool": tool,
            "ode": ode_raw,
            "solution": f"{dep_var} = {rhs_sol}",
            "solution_latex": f"{dep_var}({indep_var}) = {sp.latex(rhs_sol)}",
            "initial_conditions": ics_raw,
        }

    if tool == "linalg_compute":
        op = str(args.get("operation") or "").lower()
        if op == "eigenvalues":
            M = _parse_matrix(args.get("matrix"))
            eigs = M.eigenvals()
            lam = sp.Symbol("lambda")
            charpoly = sp.factor(M.charpoly(lam).as_expr())
            eig_list = []
            for ev, mult in eigs.items():
                eig_list.extend([str(sp.simplify(ev))] * int(mult))
            return {
                "ok": True,
                "tool": tool,
                "operation": op,
                "eigenvalues": eig_list,
                "characteristic_polynomial": str(charpoly),
                "characteristic_polynomial_latex": sp.latex(charpoly),
            }
        if op == "determinant":
            M = _parse_matrix(args.get("matrix"))
            det_v = sp.simplify(M.det())
            return {"ok": True, "tool": tool, "operation": op, "determinant": str(det_v), "determinant_latex": sp.latex(det_v)}
        if op == "dot_product":
            va = _parse_vector(args.get("vector_a"))
            vb = _parse_vector(args.get("vector_b"))
            dot_v = sp.simplify(sum(a * b for a, b in zip(va, vb)))
            return {"ok": True, "tool": tool, "operation": op, "dot_product": str(dot_v), "is_orthogonal": bool(dot_v == 0)}
        if op == "cross_product":
            va = _parse_vector(args.get("vector_a"))
            vb = _parse_vector(args.get("vector_b"))
            cp = [
                sp.simplify(va[1] * vb[2] - va[2] * vb[1]),
                sp.simplify(va[2] * vb[0] - va[0] * vb[2]),
                sp.simplify(va[0] * vb[1] - va[1] * vb[0]),
            ]
            return {"ok": True, "tool": tool, "operation": op, "cross_product": [str(c) for c in cp], "cross_product_latex": f"({', '.join(sp.latex(c) for c in cp)})"}
        return {"ok": False, "error": f"Unknown linalg op: {op}"}

    if tool == "number_theory_compute":
        op = str(args.get("operation") or "").lower()
        if op == "modular_arithmetic":
            base = int(args["base"])
            exp = int(args["exponent"])
            mod = int(args["modulus"])
            rem = pow(base, exp, mod)
            return {"ok": True, "tool": tool, "operation": op, "expression": f"{base}^{exp} mod {mod}", "remainder": rem}
        if op == "primality":
            expr_s = str(args["number"]).replace("^", "**").replace(",", "").strip()
            n_val = int(sp.simplify(safe_sympify(expr_s, locals={})))
            is_p = bool(sp.isprime(n_val))
            res = {"ok": True, "tool": tool, "operation": op, "number": str(n_val), "is_prime": is_p}
            if not is_p and abs(n_val) < 10**12:
                res["factorization"] = {str(k): int(v) for k, v in sp.factorint(n_val).items()}
            return res
        if op == "gcd_lcm":
            a = abs(int(args["a"]))
            b = abs(int(args["b"]))
            g = math.gcd(a, b)
            l = (a * b) // g if g else 0
            return {"ok": True, "tool": tool, "operation": op, "a": a, "b": b, "gcd": g, "lcm": l}
        if op == "word_arrangements":
            word = re.sub(r"[^a-zA-Z]", "", str(args["word"])).upper()
            counts = Counter(word)
            denom = 1
            for c in counts.values():
                denom *= math.factorial(c)
            total = math.factorial(len(word)) // denom
            return {"ok": True, "tool": tool, "operation": op, "word": word, "length": len(word), "letter_counts": dict(counts), "count": total}
        if op == "pythagorean_perimeter":
            P = int(args["perimeter"])
            if P <= 0:
                return {"ok": False, "error": "Perimeter must be a positive integer"}
            if P % 2 != 0:
                return {
                    "ok": True,
                    "tool": tool,
                    "operation": op,
                    "perimeter": P,
                    "half_perimeter": None,
                    "half_perimeter_is_prime": False,
                    "exists": False,
                    "solutions": [],
                    "impossibility_reason": f"Every integer right triangle has perimeter P = 2km(m + n), which must be even; since {P} is odd, no positive integer right triangle can have perimeter {P}."
                }
            H = P // 2
            is_h_prime = bool(sp.isprime(H))
            h_factors = {str(k): int(v) for k, v in sp.factorint(H).items()} if H < 10**12 else {}
            sol_set = set()
            divs = sp.divisors(H) if H <= 10**9 else []
            for m in divs:
                if m < 2:
                    continue
                rem_after_m = H // m
                for s in sp.divisors(rem_after_m):
                    # s = m + n with 1 <= n < m  <=>  m < s < 2m
                    if m < s < 2 * m:
                        n = s - m
                        if math.gcd(m, n) == 1 and ((m - n) % 2 == 1):
                            k = rem_after_m // s
                            a = k * (m * m - n * n)
                            b = 2 * k * m * n
                            c = k * (m * m + n * n)
                            triple = tuple(sorted((a, b, c)))
                            if triple[0] > 0 and sum(triple) == P and triple[0] ** 2 + triple[1] ** 2 == triple[2] ** 2:
                                sol_set.add(triple)
            solutions = [list(t) for t in sorted(sol_set)]
            reason = None
            if not solutions:
                if is_h_prime:
                    reason = (
                        f"Using Euclid's parameterization a = k(m^2 - n^2), b = 2kmn, c = k(m^2 + n^2) "
                        f"with positive integers k >= 1, m > n >= 1, gcd(m, n) = 1, and opposite parity, "
                        f"the perimeter is P = 2km(m + n) = {P}, so km(m + n) = {H}. "
                        f"Since {H} is prime and both m >= 2 and m + n >= 3 are integers strictly greater than 1, "
                        f"no positive integers (k, m, n) exist. Do NOT claim perimeter must be divisible by 4 or 12 "
                        f"(counterexample: (5, 12, 13) has perimeter 30, which is not divisible by 4)."
                    )
                else:
                    reason = (
                        f"From P = 2km(m + n) = {P}, we require km(m + n) = {H} (factorization {h_factors}) "
                        f"with m > n >= 1, gcd(m, n) = 1, and m, n of opposite parity (so m < m + n < 2m). "
                        f"Checking all divisors of {H} yields no valid pair (m, m + n), so no positive integer right triangle exists."
                    )
            return {
                "ok": True,
                "tool": tool,
                "operation": op,
                "perimeter": P,
                "half_perimeter": H,
                "half_perimeter_is_prime": is_h_prime,
                "half_perimeter_factorization": h_factors,
                "exists": len(solutions) > 0,
                "solutions": solutions,
                "impossibility_reason": reason
            }
        return {"ok": False, "error": f"Unknown number_theory op: {op}"}

    if tool == "taylor_expand":
        fn_raw = str(args.get("function") or "")
        var_str = str(args.get("variable") or "x")
        center_raw = str(args.get("center", 0))
        deg = int(args.get("degree", 3))
        x = sp.Symbol(var_str, real=True)
        loc = make_base_locals()
        loc[var_str] = x
        fn_e = safe_sympify(normalize_math_expr(fn_raw, use_real_domain=True), locals=loc)
        c_e = safe_sympify(normalize_math_expr(center_raw, use_real_domain=True), locals=loc)
        poly = sp.expand(sp.series(fn_e, x, c_e, deg + 1).removeO())
        return {"ok": True, "tool": tool, "function": fn_raw, "degree": deg, "center": str(c_e), "polynomial": str(poly), "polynomial_latex": sp.latex(poly)}

    if tool == "implicit_diff":
        eq_raw = str(args.get("equation") or "")
        dep_var = str(args.get("dependent_var") or "y")
        indep_var = str(args.get("independent_var") or "x")
        point = args.get("point")
        x = sp.Symbol(indep_var, real=True)
        y = sp.Symbol(dep_var, real=True)
        loc = make_base_locals()
        loc[indep_var] = x
        loc[dep_var] = y
        eq_norm = re.sub(rf"\b{re.escape(indep_var)}{re.escape(dep_var)}\b", f"{indep_var}*{dep_var}", eq_raw)
        eq_norm = re.sub(rf"\b{re.escape(dep_var)}{re.escape(indep_var)}\b", f"{dep_var}*{indep_var}", eq_norm)
        lhs_s, rhs_s = eq_norm.split("=", 1)
        F = safe_sympify(normalize_math_expr(lhs_s, use_real_domain=True), locals=loc) - safe_sympify(normalize_math_expr(rhs_s, use_real_domain=True), locals=loc)
        dydx = sp.simplify(-sp.diff(F, x) / sp.diff(F, y))
        out = {"ok": True, "tool": tool, "equation": eq_raw, "symbolic_derivative": str(dydx), "symbolic_derivative_latex": sp.latex(dydx)}
        if isinstance(point, dict) and indep_var in point and dep_var in point:
            px = safe_sympify(normalize_math_expr(str(point[indep_var]), use_real_domain=True), locals=loc)
            py = safe_sympify(normalize_math_expr(str(point[dep_var]), use_real_domain=True), locals=loc)
            val = sp.simplify(dydx.subs({x: px, y: py}))
            out["point"] = {indep_var: str(px), dep_var: str(py)}
            out["value_at_point"] = str(val)
            out["value_at_point_latex"] = sp.latex(val)
        return out

    return {"ok": False, "error": f"Unknown tool: {tool}"}


def handle_request(payload: dict) -> dict:
    try:
        validate_payload_strings(payload)
    except UnsafeMathExpressionError as sec_err:
        return {"ok": False, "error": f"UNSAFE_EXPRESSION: {sec_err}"}
    tasks = payload.get("tasks") or []
    results = []
    for t in tasks[:6]:
        try:
            results.append(_run_tool(t))
        except Exception as e:
            results.append({"ok": False, "tool": t.get("tool"), "error": str(e)})
    return {"ok": True, "results": results}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req_id = None
        try:
            payload = json.loads(line)
            req_id = payload.get("_id")
            res = handle_request(payload)
        except Exception as e:
            res = {"ok": False, "error": str(e)}
        if req_id is not None:
            res["_id"] = req_id
        print(json.dumps(res, allow_nan=False), flush=True)


if __name__ == "__main__":
    main()
