import logging

logger = logging.getLogger(__name__)

# Fixed emoji set (✅ ❌ 🤔 ⏳ 🔄 ⚖️ ℹ️)
_USER_MESSAGES = {
    "VERIFIED": "✅ That looks correct! Here's why:",
    "ERROR": "❌ I couldn't verify that answer reliably, so I'm not going to present it as correct.",
    "UNKNOWN": "🤔 I don't have enough information to verify that confidently.",
    "TIMEOUT": "⏳ That one gave me a workout. I couldn't finish checking it carefully enough, so I don't want to guess.",
    "RETRY": "🔄 I caught a mistake in my reasoning. Let me correct it.",
    "DISAGREEMENT": "⚖️ My checks didn't agree, so I'm not going to pretend I'm certain.",
    # Arithmetic / general computation errors
    "INCORRECT_RESULT": "❌ That doesn't match what I get when I work through the calculation.",
    "UNDEFINED": "❌ That expression is mathematically undefined — it involves something like division by zero.",
    # Algebra errors
    "EXTRANEOUS_ROOT": "❌ One of those solutions doesn't actually satisfy the original equation.",
    "LOST_ROOT": "❌ There's a valid solution missing from that answer.",
    "NON_EQUIVALENT": "❌ Those two expressions aren't algebraically equivalent.",
    "NON_EQUIVALENT_EQUATIONS": "❌ Those two equation steps aren't algebraically equivalent.",
    "INVALID_COUNTEREXAMPLE": "❌ That point actually satisfies both sides, so it doesn't refute the claim.",
    "INVALID_COUNTEREXAMPLE_DOMAIN": "❌ That point falls outside the natural domain where the expression is defined.",
    "DOMAIN_ENDPOINT_VIOLATION": "❌ That interval includes a value excluded from the domain (such as a denominator pole).",
    "INCORRECT_INEQUALITY_ENDPOINTS": "❌ The interval endpoints (open vs. closed brackets) don't match the inequality.",
    "INCORRECT_INEQUALITY_SOLUTION": "❌ That solution interval doesn't match the real solution set of the inequality.",
    "INCORRECT_ODE_SOLUTION": "❌ Substituting that function into the differential equation doesn't satisfy it.",
    "INITIAL_CONDITION_MISMATCH": "❌ That function solves the differential equation, but doesn't satisfy the initial condition.",
    "INCORRECT_EIGENVALUES": "❌ Those eigenvalues don't match the characteristic polynomial of the matrix.",
    "INCORRECT_DETERMINANT": "❌ That determinant doesn't match the exact value for the matrix.",
    "INCORRECT_DOT_PRODUCT": "❌ That dot product doesn't match the component-wise sum of products.",
    "INCORRECT_ORTHOGONALITY": "❌ Check the dot product — perpendicular vectors must have dot product zero.",
    "INCORRECT_CROSS_PRODUCT": "❌ That cross product doesn't match the exact 3D vector product.",
    "INCORRECT_MATRIX_INVERSE": "❌ Multiplying that matrix by the original doesn't yield the identity matrix.",
    "INCORRECT_MATRIX_PRODUCT": "❌ That matrix product doesn't match the row-by-column multiplication.",
    "INCOMPATIBLE_DIMENSIONS": "❌ Those units have incompatible physical dimensions and cannot be converted.",
    "INCORRECT_UNIT_CONVERSION": "❌ That unit conversion value doesn't match the exact SI conversion factor.",
    "INCORRECT_MODULAR_REMAINDER": "❌ That remainder doesn't match exact modular arithmetic.",
    "INCORRECT_PRIMALITY": "❌ That primality conclusion doesn't match exact primality testing.",
    "INCORRECT_GCD_LCM": "❌ That GCD or LCM value doesn't match the exact prime factorization.",
    "INCORRECT_COMBINATORICS": "❌ That combinatorial count doesn't match the exact factorial/binomial formula.",
    "INCORRECT_DIOPHANTINE_SOLUTION": "❌ Those integer values don't satisfy the Diophantine equation.",
    "INCORRECT_TAYLOR_POLYNOMIAL": "❌ That Taylor polynomial doesn't match the exact series expansion to that degree.",
    "POINT_NOT_ON_CURVE": "❌ That point does not lie on the given implicit curve.",
    # Calculus errors
    "INCORRECT_DERIVATIVE": "❌ That derivative doesn't match what I get by differentiating the expression.",
    "INCORRECT_INTEGRAL": "❌ That antiderivative isn't correct — differentiating it doesn't give the integrand.",
    "INCORRECT_SERIES_SUM": "❌ That series sum doesn't match the exact value of the summation.",
    "DIVERGENT_SERIES": "❌ That series diverges rather than converging to that value.",
    "INVALID_SUBSTITUTION": "❌ The change of variables has an error in the transformed integrand.",
    "INCORRECT_INTEGRAL_VALUE": "❌ The improper integral evaluates to a different value.",
    "INVALID_CONVERGENCE_CONDITION": "❌ The convergence condition for that integral isn't right.",
    "INCORRECT_CLOSED_FORM": "❌ The closed-form value doesn't match the integral.",
    "INVALID_CONVERGENCE_CLASSIFICATION": "❌ That convergence classification isn't correct for this integral.",
    "INCORRECT_EVALUATED_RESULT": "❌ The special-case evaluation doesn't match.",
    "INVALID_SINGULARITY_CLASSIFICATION": "❌ That singularity is classified incorrectly.",
    # Physics errors
    "INCORRECT_FORCE_BALANCE": "❌ The force balance has an error — the net force isn't what you'd expect.",
    "INCORRECT_VECTOR_COMPONENT": "❌ The trig components are mixed up in the vector decomposition.",
    "INCORRECT_NORMAL_FORCE": "❌ The normal force expression isn't correct for a surface at an angle.",
    "INCORRECT_INCLINE_ACCELERATION": "❌ The acceleration along the incline doesn't match the physics.",
    "INCORRECT_STABILITY_CLASSIFICATION": "❌ The stability classification doesn't match the multiplier value.",
    "INCORRECT_STABILITY_INTERVAL": "❌ The stability interval doesn't match the condition |f'(x*)| < 1.",
    "FALSE_PHYSICAL_LAW": "❌ That contradicts a fundamental physical law.",
    "FALSE_PHYSICAL_REASONING": "❌ The physical reasoning has a conceptual error.",
    "INCONSISTENT_ASSUMPTION": "❌ The assumptions are contradictory — you can't have both at once.",
    "INVENTED_PHYSICAL_CONDITION": "❌ The solution introduces a physical condition that isn't in the problem.",
    "DIMENSION_ERROR": "❌ The dimensions don't match — that equation isn't physically consistent.",
    # Dynamical systems / chaos errors
    "INVALID_FIXED_POINT": "❌ That point isn't actually a fixed point of the map.",
    "FALSE_MATHEMATICAL_INFERENCE": "❌ That logical inference isn't mathematically valid.",
    "UNSUPPORTED_NUMERICAL_CLAIM": "🤔 That numerical claim needs an explicit derivation or orbit data to support it.",
    "INVALID_INVARIANT_DOMAIN": "❌ That claim ignores the domain restriction — not all orbits behave that way.",
    "INCORRECT_BIFURCATION_IDENTIFICATION": "❌ That parameter value corresponds to a different bifurcation event.",
    "INCORRECT_CONSTANT_VALUE": "❌ The numerical value cited for that constant isn't correct.",
    # Statistics
    "SIMSONS_PARADOX_TRUE": "❌ The data exhibits Simpson's paradox.",
    "SIMSONS_PARADOX_FALSE": "✅ No Simpson's paradox in this dataset.",
    "GENERAL_REASONING_INVALID": "🤔 The general reasoning about Simpson's paradox is incorrect.",
    "FALSE_POSITIVE_PHENOMENON": "❌ False positive: The defining condition of this phenomenon is absent despite enabling factors.",
    "EQUAL_RATES": "⚖️ Rates are equal; no paradox.",
    "INSUFFICIENT_DATA": "⏳ Not enough data to evaluate.",
    # Default
    "COMPOUND_HAS_ERRORS": "❌ The reasoning chain has an error — let me show you where.",
    # Probability
    "INVALID_FORMULA": "❌ The formula used isn't mathematically correct.",
    "INCORRECT_THRESHOLD": "❌ That threshold value doesn't match the exact calculation.",
    # Logical and Analytical Reasoning
    "PREMISE_DATA_CONTRADICTION": "❌ Premise contradiction: Stated premise contradicts the supplied data.",
    "INVALID_INFERENCE": "❌ That inference does not logically follow from the premises.",
    "UNESTABLISHED_ASSUMPTION": "❌ That deduction requires an unstated assumption that has not been established.",
    "AFFIRMING_CONSEQUENT": "❌ Logical fallacy: affirming the consequent does not prove the premise.",
    "DENYING_ANTECEDENT": "❌ Logical fallacy: denying the antecedent does not prove the negation of the conclusion.",
    # Evidence Strength & Epistemic Bounds
    "EVIDENCE_STRENGTH_MISMATCH": "⚖️ Claim strength exceeds evidence strength: the conclusion makes a stronger claim than the premises support.",
    "UNSUPPORTED_CONCLUSION": "🤔 The conclusion is not established by the supplied evidence.",
    "NOT_ESTABLISHED": "🤔 The conclusion is not established by the supplied evidence.",
    "UNSUPPORTED_NUMERICAL_PRECISION": "🤔 That qualitative term does not establish an exact numerical measurement.",
    "CONDITION_CONFUSION": "❌ Necessary and sufficient conditions are confused in this inference.",
    "CORRELATION_NOT_CAUSATION": "⚖️ Correlation does not establish causation without controlled experimental evidence.",
    "TRANSPOSED_CONDITIONAL": "❌ That transposes the conditional probability P(A|B) with P(B|A).",
    # Default
    "DEFAULT": "ℹ️ I'm not sure how to handle that problem right now."
}

def user_message(status: str, context: dict | None = None) -> str:
    """Return the friendly, emoji‑prefixed message for the supplied status.
    ``context`` may contain ``general_reasoning_invalid`` to prepend that warning.
    """
    base_msg = _USER_MESSAGES.get(status, _USER_MESSAGES["DEFAULT"])
    if context and context.get("general_reasoning_invalid"):
        extra = _USER_MESSAGES.get("GENERAL_REASONING_INVALID", "")
        # Prepend the extra warning if present
        return f"{extra} {base_msg}" if extra else base_msg
    return base_msg

def log_internal(detail: str, level: str = "warning") -> None:
    """Write raw diagnostics to the server log – never shown to the user."""
    getattr(logger, level.lower(), logger.warning)(detail)
