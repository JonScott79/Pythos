"""
physics_verifier.py - Deterministic physics vector decomposition and dynamics verifier.
"""

import math

def verify_conical_pendulum(claim: dict) -> dict:
    """
    Verifies conical pendulum force balance and vector decomposition claims.
    """
    angle_ref = claim.get("angle_reference", "vertical") # vertical vs horizontal
    net_force_zero = claim.get("claims_net_force_zero", False)
    vertical_balance = claim.get("vertical_balance_equation") # e.g. "T*cos(theta) = Mg"
    radial_equation = claim.get("radial_equation") # e.g. "T*sin(theta) = M*v^2/R"
    
    # 1. Total net force check: In circular motion, net force CANNOT be zero
    if net_force_zero:
        return {
            "verified": False,
            "status": "INCORRECT_FORCE_BALANCE",
            "error_type": "INCORRECT_FORCE_BALANCE",
            "details": "Contradiction: In horizontal circular motion, while vertical forces balance (ΣFy = 0), the total net force is NONZERO (ΣFr = Mv²/R ≠ 0) providing centripetal acceleration."
        }

    # 2. Vector decomposition check based on angle reference
    if angle_ref == "vertical":
        # Vertical component must be cos, radial must be sin
        if claim.get("vertical_component") == "T*sin(theta)" or claim.get("radial_component") == "T*cos(theta)":
            return {
                "verified": False,
                "status": "INCORRECT_VECTOR_COMPONENT",
                "error_type": "INCORRECT_VECTOR_COMPONENT",
                "details": "Trigonometric error: When angle θ is measured from vertical, adjacent/vertical component is T*cos(θ) and opposite/radial component is T*sin(θ)."
            }

    return {
        "verified": True,
        "status": "VERIFIED",
        "details": "Conical pendulum force decomposition is physically consistent: ΣFy = T*cos(θ) - Mg = 0, ΣFr = T*sin(θ) = Mv²/R ≠ 0."
    }

def verify_free_fall_kinematics(claim: dict) -> dict:
    """
    Verifies free fall kinematics: t = sqrt(2h/g).
    """
    h = claim.get("height")
    g = claim.get("g", 9.8)
    proposed_t = claim.get("proposed_time")

    if h is not None and g is not None:
        try:
            exact_t = math.sqrt(2.0 * float(h) / float(g))
            if proposed_t is not None:
                if abs(float(proposed_t) - exact_t) < 0.05:
                    return {
                        "verified": True,
                        "status": "VERIFIED",
                        "exact_time": round(exact_t, 3),
                        "details": f"t = sqrt(2*{h}/{g}) ≈ {exact_t:.3f} s"
                    }
                else:
                    return {
                        "verified": False,
                        "status": "INCORRECT_RESULT",
                        "error_type": "INCORRECT_RESULT",
                        "exact_time": round(exact_t, 3),
                        "proposed_time": proposed_t,
                        "details": f"Calculated t = {exact_t:.3f} s differs from proposed {proposed_t} s."
                    }
            return {
                "verified": True,
                "status": "VERIFIED",
                "exact_time": round(exact_t, 3)
            }
        except Exception as e:
            return {"verified": False, "status": "UNKNOWN", "reason": str(e)}

    return {"verified": False, "status": "UNKNOWN", "reason": "Missing kinematic parameters"}


# Exact SI conversion table: unit_key -> (dimension_tag, factor_to_SI_base)
# Temperature handled separately due to affine offsets (C, F, K).
import re as _re
import sympy as _sp
from safe_sympify import safe_sympify as _safe_sympify

_UNIT_TABLE = {
    # Length (SI base: m)
    "m": ("L", _sp.Integer(1)),
    "km": ("L", _sp.Integer(1000)),
    "cm": ("L", _sp.Rational(1, 100)),
    "mm": ("L", _sp.Rational(1, 1000)),
    "um": ("L", _sp.Rational(1, 1000000)),
    "nm": ("L", _sp.Rational(1, 1000000000)),
    "in": ("L", _sp.Rational(254, 10000)),
    "ft": ("L", _sp.Rational(3048, 10000)),
    "yd": ("L", _sp.Rational(9144, 10000)),
    "mi": ("L", _sp.Rational(1609344, 1000)),
    # Time (SI base: s)
    "s": ("T", _sp.Integer(1)),
    "ms": ("T", _sp.Rational(1, 1000)),
    "us": ("T", _sp.Rational(1, 1000000)),
    "ns": ("T", _sp.Rational(1, 1000000000)),
    "min": ("T", _sp.Integer(60)),
    "h": ("T", _sp.Integer(3600)),
    "day": ("T", _sp.Integer(86400)),
    # Speed (SI base: m/s)
    "m/s": ("L/T", _sp.Integer(1)),
    "km/h": ("L/T", _sp.Rational(1000, 3600)),
    "cm/s": ("L/T", _sp.Rational(1, 100)),
    "km/s": ("L/T", _sp.Integer(1000)),
    "mph": ("L/T", _sp.Rational(1609344, 3600000)),
    "ft/s": ("L/T", _sp.Rational(3048, 10000)),
    "knot": ("L/T", _sp.Rational(1852, 3600)),
    # Mass (SI base: kg)
    "kg": ("M", _sp.Integer(1)),
    "g": ("M", _sp.Rational(1, 1000)),
    "mg": ("M", _sp.Rational(1, 1000000)),
    "ug": ("M", _sp.Rational(1, 1000000000)),
    "t": ("M", _sp.Integer(1000)),
    "lb": ("M", _sp.Rational(45359237, 100000000)),
    "oz": ("M", _sp.Rational(45359237, 1600000000)),
    # Force (SI base: N)
    "N": ("F", _sp.Integer(1)),
    "kN": ("F", _sp.Integer(1000)),
    "mN": ("F", _sp.Rational(1, 1000)),
    # Energy (SI base: J)
    "J": ("E", _sp.Integer(1)),
    "kJ": ("E", _sp.Integer(1000)),
    "MJ": ("E", _sp.Integer(1000000)),
    "mJ": ("E", _sp.Rational(1, 1000)),
    "cal": ("E", _sp.Rational(4184, 1000)),
    "kcal": ("E", _sp.Integer(4184)),
    "Wh": ("E", _sp.Integer(3600)),
    "kWh": ("E", _sp.Integer(3600000)),
    # Power (SI base: W)
    "W": ("P", _sp.Integer(1)),
    "kW": ("P", _sp.Integer(1000)),
    "MW": ("P", _sp.Integer(1000000)),
    "mW": ("P", _sp.Rational(1, 1000)),
    # Angle (SI base: rad)
    "rad": ("ANGLE", _sp.Integer(1)),
    "deg": ("ANGLE", _sp.pi / _sp.Integer(180)),
    # Electrical
    "A": ("I", _sp.Integer(1)),
    "mA": ("I", _sp.Rational(1, 1000)),
    "uA": ("I", _sp.Rational(1, 1000000)),
    "V": ("V", _sp.Integer(1)),
    "mV": ("V", _sp.Rational(1, 1000)),
    "kV": ("V", _sp.Integer(1000)),
    "Ohm": ("R", _sp.Integer(1)),
    "kOhm": ("R", _sp.Integer(1000)),
    "MOhm": ("R", _sp.Integer(1000000)),
    # Pressure (SI base: Pa)
    "Pa": ("PRESS", _sp.Integer(1)),
    "kPa": ("PRESS", _sp.Integer(1000)),
    "MPa": ("PRESS", _sp.Integer(1000000)),
    "bar": ("PRESS", _sp.Integer(100000)),
    "atm": ("PRESS", _sp.Integer(101325)),
    # Frequency (SI base: Hz)
    "Hz": ("FREQ", _sp.Integer(1)),
    "kHz": ("FREQ", _sp.Integer(1000)),
    "MHz": ("FREQ", _sp.Integer(1000000)),
    "GHz": ("FREQ", _sp.Integer(1000000000)),
}

_UNIT_ALIASES = {
    "meter": "m", "meters": "m", "metre": "m", "metres": "m",
    "kilometer": "km", "kilometers": "km", "kilometre": "km", "kilometres": "km",
    "centimeter": "cm", "centimeters": "cm", "millimeter": "mm", "millimeters": "mm",
    "mile": "mi", "miles": "mi", "foot": "ft", "feet": "ft", "inch": "in", "inches": "in", "yard": "yd", "yards": "yd",
    "sec": "s", "secs": "s", "second": "s", "seconds": "s",
    "mins": "min", "minute": "min", "minutes": "min",
    "hr": "h", "hrs": "h", "hour": "h", "hours": "h", "days": "day",
    "m/sec": "m/s", "meters/s": "m/s", "meters per second": "m/s", "metres per second": "m/s", "m s^-1": "m/s", "m*s^-1": "m/s",
    "km/hr": "km/h", "kph": "km/h", "kmh": "km/h", "kilometers per hour": "km/h", "kilometres per hour": "km/h", "km h^-1": "km/h",
    "mi/h": "mph", "mi/hr": "mph", "miles per hour": "mph",
    "knots": "knot", "kt": "knot", "kts": "knot",
    "kilogram": "kg", "kilograms": "kg", "gram": "g", "grams": "g", "milligram": "mg", "milligrams": "mg", "lbs": "lb", "pound": "lb", "pounds": "lb", "tonne": "t", "tonnes": "t",
    "newton": "N", "newtons": "N", "n": "N", "kn": "kN", "mn": "mN",
    "joule": "J", "joules": "J", "j": "J", "kj": "kJ", "mj": "MJ",
    "watt": "W", "watts": "W", "w": "W", "kw": "kW", "mw": "MW",
    "radian": "rad", "radians": "rad", "degree": "deg", "degrees": "deg", "°": "deg",
    "amp": "A", "amps": "A", "ampere": "A", "amperes": "A", "a": "A", "ma": "mA",
    "volt": "V", "volts": "V", "v": "V", "mv": "mV", "kv": "kV",
    "ohm": "Ohm", "ohms": "Ohm", "ω": "Ohm", "Ω": "Ohm", "\\omega": "Ohm", "kΩ": "kOhm", "kohm": "kOhm", "mohm": "MOhm",
    "pa": "Pa", "kpa": "kPa", "mpa": "MPa",
    "hz": "Hz", "khz": "kHz", "mhz": "MHz", "ghz": "GHz",
    "k": "K", "kelvin": "K", "c": "C", "°c": "C", "celsius": "C", "f": "F", "°f": "F", "fahrenheit": "F",
}


def _normalize_unit(u: str) -> str:
    s = str(u or "").strip()
    s = _re.sub(r"\\text\{([^{}]+)\}|\\mathrm\{([^{}]+)\}|\\operatorname\{([^{}]+)\}", lambda m: (m.group(1) or m.group(2) or m.group(3)).strip(), s)
    s = s.replace("\\Omega", "Ω").replace("\\mu", "u").replace("μ", "u").replace("·", "*").strip()
    s = _re.sub(r"\s*/\s*", "/", s)
    s = _re.sub(r"\s+", " ", s).strip()
    if s in _UNIT_TABLE or s in ("K", "C", "F"):
        return s
    low = s.lower()
    if low in _UNIT_ALIASES:
        return _UNIT_ALIASES[low]
    return s


def verify_unit_conversion(claim: dict) -> dict:
    """
    Deterministically verifies SI & physical unit conversions (e.g. 72 km/h = 20 m/s,
    180 deg = pi rad, 0 C = 273.15 K) and flags dimensional mismatches (e.g. m -> s).
    """
    src_val_raw = claim.get("source_value")
    src_unit_raw = claim.get("source_unit")
    tgt_val_raw = claim.get("target_value")
    tgt_unit_raw = claim.get("target_unit")

    if src_val_raw is None or not src_unit_raw or tgt_val_raw is None or not tgt_unit_raw:
        return {"verified": False, "status": "UNKNOWN", "reason": "Missing unit conversion parameters"}

    try:
        su = _normalize_unit(src_unit_raw)
        tu = _normalize_unit(tgt_unit_raw)

        u_loc = {"pi": _sp.pi, "sqrt": _sp.sqrt}
        def _parse_val(v):
            if isinstance(v, int):
                return _sp.Integer(v)
            s = str(v).strip().replace("\u2212", "-").replace("\\pi", "pi").replace("π", "pi").replace("^", "**")
            s = _re.sub(r"\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}", r"(\1)/(\2)", s)
            s = _re.sub(r"(\d)\s*(pi\b)", r"\1*\2", s)
            return _safe_sympify(s, locals=u_loc)

        src_val = _parse_val(src_val_raw)
        tgt_val = _parse_val(tgt_val_raw)

        # Temperature affine conversions
        temp_units = {"K", "C", "F"}
        if su in temp_units or tu in temp_units:
            if not (su in temp_units and tu in temp_units):
                return {
                    "verified": False,
                    "status": "INCOMPATIBLE_DIMENSIONS",
                    "error_type": "INCOMPATIBLE_DIMENSIONS",
                    "details": f"Incompatible physical dimensions: cannot convert temperature unit '{su}' to '{tu}'."
                }
            # Convert source to Kelvin
            if su == "K":
                k_val = src_val
            elif su == "C":
                k_val = src_val + _sp.Rational(27315, 100)
            else:
                k_val = (src_val - _sp.Integer(32)) * _sp.Rational(5, 9) + _sp.Rational(27315, 100)
            # Convert Kelvin to target
            if tu == "K":
                exact_tgt = _sp.simplify(k_val)
            elif tu == "C":
                exact_tgt = _sp.simplify(k_val - _sp.Rational(27315, 100))
            else:
                exact_tgt = _sp.simplify((k_val - _sp.Rational(27315, 100)) * _sp.Rational(9, 5) + _sp.Integer(32))
        else:
            if su not in _UNIT_TABLE or tu not in _UNIT_TABLE:
                return {"verified": False, "status": "UNKNOWN", "reason": f"Unrecognized unit(s): {su} -> {tu}"}
            dim_s, fac_s = _UNIT_TABLE[su]
            dim_t, fac_t = _UNIT_TABLE[tu]
            if dim_s != dim_t:
                return {
                    "verified": False,
                    "status": "INCOMPATIBLE_DIMENSIONS",
                    "error_type": "INCOMPATIBLE_DIMENSIONS",
                    "source_dimension": dim_s,
                    "target_dimension": dim_t,
                    "details": f"Incompatible physical dimensions: '{su}' ({dim_s}) cannot be converted to '{tu}' ({dim_t})."
                }
            exact_tgt = _sp.simplify(src_val * fac_s / fac_t)

        diff = _sp.simplify(exact_tgt - tgt_val)
        is_match = (diff == 0)
        if not is_match:
            exact_f = float(_sp.N(exact_tgt, 25))
            tgt_f = float(_sp.N(tgt_val, 25))
            scale = max(1.0, abs(exact_f))
            is_match = abs(exact_f - tgt_f) / scale < 1e-4

        if is_match:
            return {
                "verified": True,
                "status": "VERIFIED",
                "exact_target_value": str(exact_tgt),
                "source_unit": su,
                "target_unit": tu,
                "details": f"Unit conversion verified: {src_val_raw} {su} = {exact_tgt} {tu}."
            }
        return {
            "verified": False,
            "status": "INCORRECT_UNIT_CONVERSION",
            "error_type": "INCORRECT_UNIT_CONVERSION",
            "exact_target_value": str(exact_tgt),
            "proposed_target_value": str(tgt_val),
            "source_unit": su,
            "target_unit": tu,
            "details": f"Unit conversion error: {src_val_raw} {su} = {exact_tgt} {tu}, not {tgt_val_raw} {tu}."
        }
    except Exception as e:
        return {"verified": False, "status": "UNKNOWN", "reason": str(e)}

