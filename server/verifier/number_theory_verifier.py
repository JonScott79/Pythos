"""
number_theory_verifier.py - Exact Number Theory & Combinatorics Verifier for Pythos (v1.9.17)

Supports deterministic verification of:
- Modular arithmetic & modular exponentiation (e.g. 7^2026 mod 100 = 49)
- Primality testing including Mersenne primes (e.g. 2^31 - 1 is prime)
- GCD & LCM (e.g. gcd(252, 198) = 18, lcm(252, 198) = 2772)
- Combinatorics: word permutations with repetition (MISSISSIPPI -> 34650), nCr, nPr
- Diophantine / Pell integer equation verification (e.g. x^2 - 2y^2 = 1 at x=3, y=2)
"""

import math
import re
from collections import Counter
import sympy as sp
from safe_sympify import safe_sympify


def _parse_exact_int(val):
    if isinstance(val, bool):
        raise ValueError("Boolean is not an integer")
    if isinstance(val, int):
        return val
    s = str(val).strip().replace(",", "").replace(" ", "").replace("\u2212", "-")
    s = s.replace("^", "**")
    expr = safe_sympify(s, locals={})
    simp = sp.simplify(expr)
    if simp.is_Integer:
        return int(simp)
    raise ValueError(f"Value '{val}' is not an exact integer")


def verify_number_theory(claim: dict) -> dict:
    """
    Dispatches number theory & combinatorics verification based on `operation` or `claim_type`.
    """
    if not isinstance(claim, dict):
        return {"verified": False, "status": "UNKNOWN", "reason": "Invalid number theory payload"}

    op = str(claim.get("operation") or claim.get("claim_type") or "").strip().lower()
    try:
        if op in ("modular_arithmetic", "mod_exp", "remainder"):
            modulus = _parse_exact_int(claim.get("modulus"))
            if modulus <= 0:
                return {"verified": False, "status": "UNKNOWN", "reason": "Modulus must be positive"}
            proposed = _parse_exact_int(claim.get("proposed_remainder"))

            if claim.get("base") is not None and claim.get("exponent") is not None:
                base = _parse_exact_int(claim.get("base"))
                exp = _parse_exact_int(claim.get("exponent"))
                if exp < 0:
                    return {"verified": False, "status": "UNKNOWN", "reason": "Negative exponent in modular exponentiation"}
                actual = pow(base, exp, modulus)
                desc = f"{base}^{exp} mod {modulus}"
            elif claim.get("dividend") is not None:
                dividend = _parse_exact_int(claim.get("dividend"))
                actual = dividend % modulus
                desc = f"{dividend} mod {modulus}"
            else:
                return {"verified": False, "status": "UNKNOWN", "reason": "Missing base/exponent or dividend"}

            if proposed == actual:
                return {
                    "verified": True,
                    "status": "VERIFIED",
                    "operation": "modular_arithmetic",
                    "actual_remainder": actual,
                    "details": f"Modular remainder verified exactly: {desc} = {actual}."
                }
            return {
                "verified": False,
                "status": "INCORRECT_MODULAR_REMAINDER",
                "error_type": "INCORRECT_MODULAR_REMAINDER",
                "actual_remainder": actual,
                "proposed_remainder": proposed,
                "details": f"{desc} = {actual}, not {proposed}."
            }

        elif op in ("primality", "is_prime"):
            n_val = _parse_exact_int(claim.get("number"))
            prop_prime = claim.get("proposed_is_prime")
            if prop_prime is None:
                return {"verified": False, "status": "UNKNOWN", "reason": "Missing proposed_is_prime"}
            actual_prime = bool(sp.isprime(n_val))
            if bool(prop_prime) == actual_prime:
                return {
                    "verified": True,
                    "status": "VERIFIED",
                    "operation": "primality",
                    "number": str(n_val),
                    "is_prime": actual_prime,
                    "details": f"Primality verified: {n_val} is {'prime' if actual_prime else 'not prime'}."
                }
            return {
                "verified": False,
                "status": "INCORRECT_PRIMALITY",
                "error_type": "INCORRECT_PRIMALITY",
                "number": str(n_val),
                "is_prime": actual_prime,
                "proposed_is_prime": bool(prop_prime),
                "details": f"Primality error: {n_val} is actually {'prime' if actual_prime else 'composite/not prime'}."
            }

        elif op in ("gcd_lcm", "gcd", "lcm"):
            nums_raw = claim.get("numbers")
            if not isinstance(nums_raw, list) or len(nums_raw) < 2:
                if claim.get("a") is not None and claim.get("b") is not None:
                    nums_raw = [claim.get("a"), claim.get("b")]
                else:
                    return {"verified": False, "status": "UNKNOWN", "reason": "Need at least 2 integers for GCD/LCM"}
            nums = [abs(_parse_exact_int(x)) for x in nums_raw]
            actual_gcd = nums[0]
            actual_lcm = nums[0]
            for x in nums[1:]:
                actual_gcd = math.gcd(actual_gcd, x)
                actual_lcm = (actual_lcm * x) // math.gcd(actual_lcm, x) if (actual_lcm and x) else 0

            prop_gcd = claim.get("proposed_gcd")
            prop_lcm = claim.get("proposed_lcm")
            if prop_gcd is None and prop_lcm is None:
                return {"verified": False, "status": "UNKNOWN", "reason": "Missing proposed_gcd and proposed_lcm"}

            mismatches = []
            if prop_gcd is not None:
                pg = _parse_exact_int(prop_gcd)
                if pg != actual_gcd:
                    mismatches.append(f"GCD is {actual_gcd}, not {pg}")
            if prop_lcm is not None:
                pl = _parse_exact_int(prop_lcm)
                if pl != actual_lcm:
                    mismatches.append(f"LCM is {actual_lcm}, not {pl}")

            if mismatches:
                return {
                    "verified": False,
                    "status": "INCORRECT_GCD_LCM",
                    "error_type": "INCORRECT_GCD_LCM",
                    "actual_gcd": actual_gcd,
                    "actual_lcm": actual_lcm,
                    "details": "; ".join(mismatches) + "."
                }
            return {
                "verified": True,
                "status": "VERIFIED",
                "operation": "gcd_lcm",
                "actual_gcd": actual_gcd,
                "actual_lcm": actual_lcm,
                "details": f"Verified for {nums}: GCD = {actual_gcd}, LCM = {actual_lcm}."
            }

        elif op in ("combinatorics", "word_arrangements", "permutations", "combinations"):
            proposed = _parse_exact_int(claim.get("proposed_count"))
            if claim.get("word"):
                word = re.sub(r"[^a-zA-Z]", "", str(claim.get("word"))).upper()
                if not word:
                    return {"verified": False, "status": "UNKNOWN", "reason": "Empty word"}
                counts = Counter(word)
                denom = 1
                for c in counts.values():
                    denom *= math.factorial(c)
                actual = math.factorial(len(word)) // denom
                desc = f"distinct arrangements of '{word}'"
            elif claim.get("n") is not None and claim.get("r") is not None:
                n = _parse_exact_int(claim.get("n"))
                r = _parse_exact_int(claim.get("r"))
                if r < 0 or r > n:
                    return {"verified": False, "status": "UNKNOWN", "reason": "Invalid n, r bounds"}
                kind = str(claim.get("kind") or op).lower()
                if "perm" in kind:
                    actual = math.perm(n, r)
                    desc = f"P({n}, {r})"
                else:
                    actual = math.comb(n, r)
                    desc = f"C({n}, {r})"
            else:
                return {"verified": False, "status": "UNKNOWN", "reason": "Missing word or (n, r) for combinatorics"}

            if proposed == actual:
                return {
                    "verified": True,
                    "status": "VERIFIED",
                    "operation": "combinatorics",
                    "actual_count": actual,
                    "details": f"Combinatorial count verified: {desc} = {actual}."
                }
            return {
                "verified": False,
                "status": "INCORRECT_COMBINATORICS",
                "error_type": "INCORRECT_COMBINATORICS",
                "actual_count": actual,
                "proposed_count": proposed,
                "details": f"Combinatorial count mismatch: {desc} = {actual}, not {proposed}."
            }

        elif op in ("diophantine", "pell"):
            eq_raw = str(claim.get("equation") or "").strip()
            bindings = claim.get("proposed_solution") or claim.get("bindings")
            if not eq_raw or "=" not in eq_raw or not isinstance(bindings, dict) or not bindings:
                return {"verified": False, "status": "UNKNOWN", "reason": "Missing equation or integer bindings"}
            lhs_s, rhs_s = eq_raw.split("=", 1)
            loc = {}
            int_vals = {}
            for k, v in bindings.items():
                iv = _parse_exact_int(v)
                int_vals[k] = iv
                loc[k] = sp.Integer(iv)
            lhs_v = sp.simplify(safe_sympify(lhs_s.replace("^", "**"), locals=loc))
            rhs_v = sp.simplify(safe_sympify(rhs_s.replace("^", "**"), locals=loc))
            if lhs_v == rhs_v:
                return {
                    "verified": True,
                    "status": "VERIFIED",
                    "operation": "diophantine",
                    "solution": int_vals,
                    "details": f"Integer solution {int_vals} satisfies {eq_raw} exactly ({lhs_v} = {rhs_v})."
                }
            return {
                "verified": False,
                "status": "INCORRECT_DIOPHANTINE_SOLUTION",
                "error_type": "INCORRECT_DIOPHANTINE_SOLUTION",
                "details": f"Integer assignment {int_vals} does not satisfy {eq_raw}: LHS = {lhs_v} != RHS = {rhs_v}."
            }

        elif op == "pythagorean_perimeter":
            P = _parse_exact_int(claim.get("perimeter"))
            if P <= 0:
                return {"verified": False, "status": "UNKNOWN", "reason": "Perimeter must be positive"}
            # Reject invalid general perimeter-divisibility rules (e.g. claiming every Pythagorean triple perimeter is divisible by 4 or 12)
            if claim.get("uses_invalid_divisibility_rule") is True:
                return {
                    "verified": False,
                    "status": "INVALID_PROOF_RULE",
                    "error_type": "INVALID_PROOF_RULE",
                    "details": "Invalid divisibility argument: the perimeter of a Pythagorean triple is NOT required to be divisible by 4 or 12 (counterexample: (5, 12, 13) has perimeter 30 = 2 * 15). Use P = 2km(m + n) and factor P/2 instead."
                }
            sol_set = set()
            is_h_prime = False
            H = P // 2 if P % 2 == 0 else None
            if H is not None:
                is_h_prime = bool(sp.isprime(H))
                for m in sp.divisors(H):
                    if m < 2:
                        continue
                    rem_m = H // m
                    for s in sp.divisors(rem_m):
                        if m < s < 2 * m:
                            n = s - m
                            if math.gcd(m, n) == 1 and ((m - n) % 2 == 1):
                                k = rem_m // s
                                a = k * (m * m - n * n)
                                b = 2 * k * m * n
                                c = k * (m * m + n * n)
                                t = tuple(sorted((a, b, c)))
                                if t[0] > 0 and sum(t) == P and t[0] ** 2 + t[1] ** 2 == t[2] ** 2:
                                    sol_set.add(t)
            actual_solutions = [list(t) for t in sorted(sol_set)]
            actual_exists = len(actual_solutions) > 0
            proposed_exists = claim.get("proposed_exists")
            proposed_triple = claim.get("proposed_triple")

            if proposed_exists is False:
                if not actual_exists:
                    reason_detail = (
                        f"Verified impossibility: no positive integer right triangle has perimeter {P}"
                        + (f" (since P/2 = {H} is prime and km(m+n) = {H} has no integer solutions with m > n >= 1)." if is_h_prime else ".")
                    )
                    return {
                        "verified": True,
                        "status": "VERIFIED",
                        "operation": "pythagorean_perimeter",
                        "perimeter": P,
                        "exists": False,
                        "half_perimeter": H,
                        "half_perimeter_is_prime": is_h_prime,
                        "details": reason_detail
                    }
                return {
                    "verified": False,
                    "status": "INCORRECT_IMPOSSIBILITY_CLAIM",
                    "error_type": "INCORRECT_IMPOSSIBILITY_CLAIM",
                    "perimeter": P,
                    "exists": True,
                    "actual_solutions": actual_solutions,
                    "details": f"False impossibility claim: integer right triangle(s) with perimeter {P} DO exist, e.g. {actual_solutions[0]}."
                }
            if isinstance(proposed_triple, list) and len(proposed_triple) == 3:
                pt = sorted(_parse_exact_int(x) for x in proposed_triple)
                if pt[0] > 0 and sum(pt) == P and pt[0] ** 2 + pt[1] ** 2 == pt[2] ** 2:
                    return {
                        "verified": True,
                        "status": "VERIFIED",
                        "operation": "pythagorean_perimeter",
                        "perimeter": P,
                        "exists": True,
                        "solution": pt,
                        "details": f"Verified integer right triangle {pt} with perimeter {P}."
                    }
                return {
                    "verified": False,
                    "status": "INCORRECT_DIOPHANTINE_SOLUTION",
                    "error_type": "INCORRECT_DIOPHANTINE_SOLUTION",
                    "perimeter": P,
                    "exists": actual_exists,
                    "actual_solutions": actual_solutions,
                    "details": f"Triple {pt} is not a valid positive integer right triangle with perimeter {P}."
                }
            return {"verified": False, "status": "UNKNOWN", "reason": "Missing proposed_exists or proposed_triple for pythagorean_perimeter check"}

        return {"verified": False, "status": "UNKNOWN", "reason": f"Unsupported number theory operation: {op}"}
    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}
