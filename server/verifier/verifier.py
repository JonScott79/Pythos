"""
verifier.py - Main CLI & JSON-RPC dispatcher for Pythos Deterministic Verification Engine.
"""

import sys
import json
import traceback

if sys.platform == 'win32' or hasattr(sys.stdin, 'reconfigure'):
    try:
        sys.stdin.reconfigure(encoding='utf-8', errors='replace')
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass


def _json_sanitize(obj):
    if isinstance(obj, float):
        if obj != obj or obj in (float('inf'), float('-inf')):
            return None
        return obj
    if isinstance(obj, dict):
        return {k: _json_sanitize(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_json_sanitize(v) for v in obj]
    return obj


def _safe_json_dumps(obj) -> str:
    return json.dumps(_json_sanitize(obj), allow_nan=False)

from safe_sympify import validate_payload_strings, UnsafeMathExpressionError
from arithmetic_verifier import verify_arithmetic
from algebra_verifier import verify_algebra, verify_symbolic_equivalence, verify_equation_equivalence, verify_counterexample_refutation, verify_inequality_solution
from probability_verifier import verify_birthday_problem
from physics_verifier import verify_conical_pendulum, verify_free_fall_kinematics, verify_unit_conversion
from calculus_verifier import verify_derivative, verify_antiderivative, verify_change_of_variables, verify_limit, verify_summation, verify_ode_solution, verify_taylor_series, verify_implicit_differentiation
from linalg_verifier import verify_linear_algebra
from number_theory_verifier import verify_number_theory
from calculus_improper_verifier import verify_improper_integral
from calculus_singularity_verifier import verify_singularity_classification
from physics_universal_verifier import verify_dimensions, verify_conservation_law
from physics_mechanics_verifier import verify_gravity_invariance, verify_inclined_plane_forces, verify_energy_vs_acceleration, verify_unsupported_assumptions, verify_compound_claim
from dynamical_systems_verifier import verify_map_fixed_point, verify_map_stability, verify_chaos_concepts
from statistics_verifier import verify_simpsons_paradox
from logic_verifier import verify_logical_entailment
def dispatch_verification(payload: dict) -> dict:
    """
    Dispatches a structured claim payload to the appropriate deterministic verifier.
    """
    try:
        validate_payload_strings(payload)
    except UnsafeMathExpressionError as sec_err:
        return {
            "verified": False,
            "status": "ERROR",
            "error_type": "UNSAFE_EXPRESSION",
            "reason": str(sec_err),
        }

    domain = payload.get("domain")
    claim_type = payload.get("claim_type")
    if domain is None and isinstance(claim_type, str) and claim_type.startswith("calculus_"):
        domain = "calculus"
        claim_type = claim_type[len("calculus_"):]
    data = payload.get("data")
    if data is None:
        data = {}
    elif not isinstance(data, dict):
        return {"verified": False, "status": "UNKNOWN", "reason": "Claim 'data' field must be an object"}

    try:
        if claim_type == "compound_claim" or domain == "compound":
            return verify_compound_claim(data)

        elif claim_type == "symbolic_equivalence" or claim_type == "trig_identity":
            return verify_symbolic_equivalence(data)

        elif claim_type in ("equation_equivalence", "equation_step_equivalence"):
            return verify_equation_equivalence(data)

        elif claim_type in ("counterexample_refutation", "counterexample"):
            return verify_counterexample_refutation(data)

        elif claim_type in ("inequality_solution", "inequality"):
            return verify_inequality_solution(data)

        elif claim_type in ("ode_solution", "ode", "differential_equation"):
            return verify_ode_solution(data)

        elif claim_type in ("taylor_series", "taylor_polynomial", "maclaurin_series"):
            return verify_taylor_series(data)

        elif claim_type in ("implicit_differentiation", "implicit_derivative"):
            return verify_implicit_differentiation(data)

        elif domain in ("number_theory", "combinatorics") or claim_type in ("number_theory", "modular_arithmetic", "primality", "gcd_lcm", "combinatorics", "diophantine", "pythagorean_perimeter"):
            if isinstance(data, dict) and "operation" not in data and claim_type and claim_type != "number_theory":
                data["operation"] = claim_type
            return verify_number_theory(data)

        elif domain in ("linear_algebra", "linalg") or claim_type in ("linear_algebra", "eigenvalues", "determinant", "dot_product", "orthogonal", "cross_product", "matrix_inverse", "matrix_multiply"):
            if isinstance(data, dict) and "operation" not in data and claim_type and claim_type != "linear_algebra":
                data["operation"] = claim_type
            return verify_linear_algebra(data)

        elif claim_type in ("unit_conversion", "si_conversion"):
            return verify_unit_conversion(data)

        elif domain == "arithmetic" or claim_type == "arithmetic":
            return verify_arithmetic(data)
        
        elif domain == "algebra" or claim_type == "algebra":
            return verify_algebra(data)
        
        elif domain == "calculus":
            if claim_type == "derivative":
                return verify_derivative(data)
            elif claim_type == "antiderivative" or claim_type == "integral":
                return verify_antiderivative(data)
            elif claim_type == "change_of_variables" or claim_type == "u_substitution":
                return verify_change_of_variables(data)
            elif claim_type in ("improper_integral", "parameterized_integral", "definite_integral"):
                return verify_improper_integral(data)
            elif claim_type == "singularity_classification" or claim_type == "singularity":
                return verify_singularity_classification(data)
            elif claim_type == "limit":
                return verify_limit(data)
            elif claim_type in ("summation", "series", "series_sum", "infinite_series", "finite_series"):
                return verify_summation(data)
            elif claim_type in ("ode_solution", "ode", "differential_equation"):
                return verify_ode_solution(data)
            elif claim_type in ("taylor_series", "taylor_polynomial", "maclaurin_series"):
                return verify_taylor_series(data)
            elif claim_type in ("implicit_differentiation", "implicit_derivative"):
                return verify_implicit_differentiation(data)
            else:
                return {"verified": False, "status": "UNKNOWN", "reason": f"Unsupported calculus claim_type: {claim_type}"}
        
        elif domain == "probability" or claim_type in ["birthday_problem", "conditional_probability", "bayes"]:
            if claim_type in ["conditional_probability", "bayes"] or "base_rate" in data:
                from probability_verifier import verify_conditional_probability
                return verify_conditional_probability(data)
            return verify_birthday_problem(data)

        elif domain == "dynamical_systems" or domain == "chaos":
            if claim_type == "fixed_point" or claim_type == "map_fixed_point":
                return verify_map_fixed_point(data)
            elif claim_type == "stability" or claim_type == "map_stability":
                return verify_map_stability(data)
            elif claim_type == "chaos_concepts" or claim_type == "bifurcation" or claim_type == "predictability":
                return verify_chaos_concepts(data)
            else:
                return {"verified": False, "status": "UNKNOWN", "reason": f"Unsupported dynamical systems claim_type: {claim_type}"}
        
        elif domain == "physics":
            if claim_type == "conical_pendulum":
                return verify_conical_pendulum(data)
            elif claim_type == "free_fall":
                return verify_free_fall_kinematics(data)
            elif claim_type == "dimensions" or claim_type == "dimensional_analysis":
                return verify_dimensions(data)
            elif claim_type == "conservation_law" or claim_type == "conservation_of_energy":
                return verify_conservation_law(data)
            elif claim_type == "gravity_invariance" or claim_type == "gravity_speed_independence":
                return verify_gravity_invariance(data)
            elif claim_type == "inclined_plane" or claim_type == "incline_dynamics":
                return verify_inclined_plane_forces(data)
            elif claim_type == "energy_vs_acceleration" or claim_type == "instantaneous_acceleration":
                return verify_energy_vs_acceleration(data)
            elif claim_type == "unsupported_assumptions" or claim_type == "invented_conditions":
                return verify_unsupported_assumptions(data)
            elif claim_type in ("unit_conversion", "si_conversion"):
                return verify_unit_conversion(data)
            else:
                return {"verified": False, "status": "UNKNOWN", "reason": f"Unsupported physics claim_type: {claim_type}"}
        
        elif domain == "statistics" or claim_type in ["simpsons_paradox", "causal_inference", "statistical_significance", "sample_uncertainty"]:
            if claim_type == "causal_inference" or "study_type" in data:
                from statistics_verifier import verify_causal_inference
                return verify_causal_inference(data)
            elif claim_type == "statistical_significance" or "p_value" in data:
                from statistics_verifier import verify_statistical_significance
                return verify_statistical_significance(data)
            elif claim_type == "sample_uncertainty" or "sample_size" in data:
                from statistics_verifier import verify_sample_uncertainty
                return verify_sample_uncertainty(data)
            return verify_simpsons_paradox(data)

        elif domain == "logic" or claim_type in [
            "logical_entailment", "implication", "logic", "deduction", "fallacy",
            "assumption_audit", "premise_data_consistency", "premise_consistency",
            "phenomenon_entailment", "evidence_strength", "condition_verification",
            "condition_reasoning", "unsupported_precision", "universal_refutation",
            "reasoning_step_audit"
        ]:
            # Ensure claim_type is passed in data dictionary for logic_verifier
            if isinstance(data, dict) and "claim_type" not in data and claim_type:
                data["claim_type"] = claim_type
            return verify_logical_entailment(data)

        else:
            return {"verified": False, "status": "UNKNOWN", "reason": f"Unknown verification domain: {domain}"}

    except Exception as e:
        return {
            "verified": False,
            "status": "ERROR",
            "error": str(e)
        }


def dispatch_payload(payload):
    """
    Supports both single-claim dict payloads and batch list payloads.
    """
    if isinstance(payload, list):
        return [dispatch_verification(item) if isinstance(item, dict) else {"verified": False, "status": "ERROR", "error": "Invalid batch item"} for item in payload]
    elif isinstance(payload, dict) and isinstance(payload.get("batch"), list):
        return [dispatch_verification(item) if isinstance(item, dict) else {"verified": False, "status": "ERROR", "error": "Invalid batch item"} for item in payload["batch"]]
    elif isinstance(payload, dict):
        return dispatch_verification(payload)
    else:
        return {"verified": False, "status": "ERROR", "error": "Unsupported payload type"}


MAX_DAEMON_LINE_BYTES = 262144  # 256 KB per-request JSON line cap


def main():
    if len(sys.argv) > 1 and sys.argv[1] == "--daemon":
        for line in sys.stdin:
            if len(line.encode("utf-8", errors="replace")) > MAX_DAEMON_LINE_BYTES:
                print(_safe_json_dumps({
                    "verified": False,
                    "status": "ERROR",
                    "error_type": "PAYLOAD_TOO_LARGE",
                    "error": f"Verifier payload exceeds {MAX_DAEMON_LINE_BYTES} bytes"
                }), flush=True)
                continue
            line = line.strip()
            if not line:
                continue
            req_id = None
            try:
                payload = json.loads(line)
                if isinstance(payload, dict):
                    req_id = payload.get("_id")
                res = dispatch_payload(payload)
                if req_id is not None:
                    if isinstance(res, dict):
                        res["_id"] = req_id
                        out = res
                    else:
                        out = {"_id": req_id, "results": res}
                else:
                    out = res
                print(_safe_json_dumps(out), flush=True)
            except Exception as e:
                err_res = {"verified": False, "status": "ERROR", "error": str(e)}
                if req_id is not None:
                    err_res["_id"] = req_id
                print(_safe_json_dumps(err_res), flush=True)
        return

    if len(sys.argv) > 1:
        # Read JSON string argument
        try:
            payload = json.loads(sys.argv[1])
            res = dispatch_payload(payload)
            print(_safe_json_dumps(res))
        except Exception as e:
            print(_safe_json_dumps({"verified": False, "status": "ERROR", "error": str(e)}))
    else:
        # Read from stdin
        try:
            line = sys.stdin.read()
            if line.strip():
                payload = json.loads(line)
                res = dispatch_payload(payload)
                print(_safe_json_dumps(res))
            else:
                print(_safe_json_dumps({"verified": False, "status": "UNKNOWN", "reason": "Empty input"}))
        except Exception as e:
            print(_safe_json_dumps({"verified": False, "status": "ERROR", "error": str(e)}))

if __name__ == "__main__":
    main()
