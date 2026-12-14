// problemClassifier.js
// Intelligent Problem Domain & Subtype Classifier for Pythos.
// Determines domain, specific mathematical/physical subtype, known/unknown quantities,
// assumptions, constraints, and specialized reasoning protocol BEFORE calculation.

const math = require('mathjs');
const { canonicalizeStemTypos, transpileSpokenMath } = require('./inputInterpreter');

// ==========================================
// 1. PROBLEM DOMAIN & SUBTYPE CONSTANTS
// ==========================================

const DOMAINS = {
  ARITHMETIC: 'ARITHMETIC',
  ALGEBRA: 'ALGEBRA',
  CALCULUS: 'CALCULUS',
  GEOMETRY: 'GEOMETRY',
  TRIGONOMETRY: 'TRIGONOMETRY',
  PROBABILITY: 'PROBABILITY',
  STATISTICS: 'STATISTICS',
  LINEAR_ALGEBRA: 'LINEAR_ALGEBRA',
  DISCRETE_MATH: 'DISCRETE_MATH',
  PHYSICS: 'PHYSICS',
  CONCEPTUAL: 'CONCEPTUAL',
  INTERDISCIPLINARY: 'INTERDISCIPLINARY',
  OFF_TOPIC: 'OFF_TOPIC',
  MIXED: 'MIXED',
  UNKNOWN: 'UNKNOWN'
};

const PROTOCOLS = {
  OFF_TOPIC_REDIRECT: [
    'Acknowledge the student\'s casual remark or question warmly and naturally in one sentence',
    'Gently and courteously steer the dialogue back to mathematics, physics, or active study without hostility'
  ],
  INTERDISCIPLINARY: [
    'Identify real-world, biological, economic, or computational phenomenon',
    'Extract underlying mathematical or physical relationships and governing equations',
    'Model the problem analytically with verified formulas and quantitative rigor'
  ],
  ARITHMETIC: [
    'Direct numerical calculation via deterministic calculator',
    'Preserve exact fractional and percentage representations'
  ],
  ALGEBRA: [
    'Identify variables and unknowns',
    'Identify given algebraic equations and constraints',
    'Determine applicable algebraic method (substitution, elimination, factoring, quadratic formula)',
    'Execute step-by-step symbolic solving',
    'Substitute candidate solution back into original equation to eliminate extraneous roots'
  ],
  EQUALITY_VERIFICATION: [
    'Evaluate and simplify the left-hand side and right-hand side independently',
    'Compare the reduced forms of both expressions',
    'Determine whether the equality holds or does not hold with verified deterministic proof'
  ],
  CALCULUS: [
    'Identify target function/objective and independent variable',
    'Determine domain and boundary constraints',
    'Select calculus operation (limit, derivative, definite/indefinite integral, ODE)',
    'Compute analytical result',
    'Evaluate boundary conditions or critical points where applicable'
  ],
  OPTIMIZATION: [
    'Identify objective function to maximize or minimize',
    'Identify all geometric/physical constraints and boundary limits',
    'Express objective as a single-variable function f(x) via constraint substitution',
    'Find stationary points by setting derivative f\'(x) = 0',
    'Classify extrema via second derivative test f\'\'(x) and check endpoint boundaries',
    'Verify physical and dimensional validity of dimensions and optimal value'
  ],
  PROBABILITY: [
    'Identify sample space, elementary events, and outcome conditions',
    'Identify whether marginal, joint, or conditional probabilities are given',
    'Establish prior base rates and conditional direction (distinguish P(A|B) from P(B|A))',
    'Check for independence vs mutual exclusivity assumptions',
    'Compute exact probability and verify bounds 0 <= P <= 1'
  ],
  BAYES: [
    'Explicitly distinguish conditional direction: Prior P(Hypothesis) and Likelihood P(Evidence|Hypothesis)',
    'Do NOT confuse P(Evidence|Hypothesis) with Posterior P(Hypothesis|Evidence)',
    'Compute total marginal probability of evidence: P(Evidence) = sum P(Evidence|H_i) * P(H_i)',
    'Compute posterior: P(Hypothesis|Evidence) = P(Evidence|Hypothesis) * P(Hypothesis) / P(Evidence)',
    'Verify denominator consistency and interpret result against prior base rates'
  ],
  SIMPSONS_PARADOX: [
    'Identify aggregated population vs disaggregated subgroups and compute exact success rates for both entities in every subgroup and overall',
    'Evaluate enabling conditions: examine subgroup sample size weights and check whether unequal group allocation / confounding creates the mathematical potential for reversal',
    'Audit the DEFINING CONDITION before assigning the label: strictly test whether the direction of the relationship reverses between subgroup comparisons and the aggregate comparison',
    'Distinguish potential from actuality: if no reversal occurred (e.g. A > B in all subgroups and A > B overall), explicitly conclude that Simpson\'s paradox is ABSENT; do NOT assign the label merely because weights differ or confounding exists',
    'If a genuine reversal occurred, provide clear mathematical intuition explaining how unequal weighting produced the flip'
  ],
  STATISTICS: [
    'Identify dataset properties, sample size n, and random variables',
    'Determine statistical objective (mean, variance, standard deviation, confidence interval, hypothesis test)',
    'Establish underlying distribution assumptions (Normal, Binomial, Poisson, t-distribution)',
    'Compute exact sample or population statistics'
  ],
  GEOMETRY: [
    'Identify geometric shape, dimensionality (2D/3D), and coordinate system',
    'Establish known dimensions, angles, and spatial constraints',
    'Select geometric formula (Area, Perimeter, Surface Area, Volume, Pythagorean theorem)',
    'Compute exact value with correct dimensional units'
  ],
  TRIGONOMETRY: [
    'Identify angle reference (degrees vs radians, standard position vs acute triangle angle)',
    'For angles in standard position, determine full 2π revolutions: note that 2k*π represents exactly k full rotations (e.g. 4π is TWO full rotations, NOT four)',
    'Compute verified coterminal angle in [0, 2π) or [0°, 360°) by adding or subtracting the appropriate multiple of 2π',
    'Locate terminal side quadrant based on quadrant boundaries in radians or degrees',
    'Identify triangle type (right triangle, oblique triangle via Law of Sines/Cosines)',
    'Apply trigonometric identities or inverse trigonometric mappings',
    'Resolve vector components without swapping sine and cosine'
  ],
  LINEAR_ALGEBRA: [
    'Identify matrix/vector dimensions and structure',
    'Determine target operation (determinant, inverse, eigenvalues, matrix multiplication, rank)',
    'Execute verified matrix arithmetic'
  ],
  PHYSICS_KINEMATICS: [
    'Establish coordinate system, origin, and positive directions',
    'Identify known initial conditions: initial position x0, initial velocity v0, launch angle theta, acceleration a (or g)',
    'Identify unknown target quantities (flight time, max height, range, impact velocity)',
    'Decompose 2D motion into independent orthogonal components (horizontal ax=0, vertical ay=-g)',
    'Select standard kinematic kinematic equations',
    'Calculate exact numerical values with physical units'
  ],
  PHYSICS_CIRCULAR_DYNAMICS: [
    'Establish inertial reference frame and radial coordinate axis pointing toward center',
    'Identify physical forces on free-body diagram (tension, gravity, normal force, friction)',
    'Decompose forces into radial and vertical components using correct angle reference',
    'Enforce vertical equilibrium (Sigma Fy = 0) to find tension or normal magnitude',
    'Enforce radial Newton\'s Second Law: Sigma Fr = m * v^2 / r = F_net != 0 (Net force is strictly non-zero and inward)',
    'Clarify that centripetal force is the resultant radial force, NOT an extra external force'
  ],
  PHYSICS_GENERAL: [
    'Identify physical system and boundary',
    'List known quantities with SI units',
    'Identify unknown target physical quantities',
    'State governing physical principles (Conservation of Energy, Newton\'s Laws, Conservation of Momentum)',
    'Construct algebraic system from physical laws',
    'Solve for target unknowns and verify dimensional consistency'
  ],
  CONCEPTUAL: [
    'Identify core underlying principle or concept',
    'Address student premise or conceptual misconception directly',
    'Provide clear physical/mathematical explanation with intuitive counter-example or analogy'
  ]
};

// ==========================================
// 2. EXTRACTION & CLASSIFICATION LOGIC
// ==========================================

/**
 * Extracts known numerical quantities and parameters from text.
 */
function extractKnownQuantities(text) {
  const knowns = {};

  // Acceleration: 3 m/s^2, 9.8 m/s^2, a = 5 (do not match English article 'a')
  const accMatch = text.match(/\b(?:acceleration|accel)\s*(?:=|is|of)?\s*(\d+(?:\.\d+)?)\s*(?:m\/s\^2|m\/s2)?/i) ||
                   text.match(/\ba\s*=\s*(\d+(?:\.\d+)?)\s*(?:m\/s\^2|m\/s2)?/i) ||
                   text.match(/\b(\d+(?:\.\d+)?)\s*(m\/s\^2|m\/s2)\b/i);
  if (accMatch) {
    knowns.acceleration = `${accMatch[1]} m/s^2`.trim();
  }

  // Velocity: 20 m/s, 50 km/h, v = 15, travels at 25 m/s (do not match m/s in m/s^2)
  const velMatch = text.match(/\b(?:speed|velocity|v0|v_0)\s*(?:=|is|of|at)?\s*(\d+(?:\.\d+)?)\s*(m\/s(?![\^2])|km\/h|mph|ft\/s)?/i) ||
                   text.match(/\bv\s*=\s*(\d+(?:\.\d+)?)\s*(m\/s(?![\^2])|km\/h|mph|ft\/s)?/i) ||
                   text.match(/\b(\d+(?:\.\d+)?)\s*(m\/s(?![\^2])|km\/h|mph|ft\/s)\b/i);
  if (velMatch) {
    knowns.velocity = `${velMatch[1]} ${velMatch[2] || 'm/s'}`.trim();
  }

  // Time: 5 seconds, 10 s, 2 hours, t = 3
  const timeMatch = text.match(/(?:time|duration|t)\s*(?:=|is|of)?\s*(\d+(?:\.\d+)?)\s*(seconds?|sec|s|minutes?|min|hours?|hr|h)\b/i) ||
                    text.match(/\b(\d+(?:\.\d+)?)\s*(seconds?|sec|s)\b/i);
  if (timeMatch) {
    knowns.time = `${timeMatch[1]} ${timeMatch[2] || 's'}`.trim();
  }

  // Length / Distance: preserve all quantities (e.g. 6 m, 700 cm, 12 yards, 15 yards)
  // Ensure we don't match "m" in "m/s" or "m/s^2"
  const lengthRegex = /(\d+(?:\.\d+)?)\s*(meters?|centimeters?|cm|feet|foot|ft|inches|inch|in|kilometers?|km|yards?|yd|m(?!\s*[\/+\-*^=()]))\b/gi;
  const lengthMatches = [...text.matchAll(lengthRegex)];
  if (lengthMatches.length > 0) {
    knowns.lengths = lengthMatches.map(m => m[0]);
    knowns.distanceOrLength = lengthMatches[0][0]; // backward compatibility

    // Check for dimensional compatibility & multi-unit variations using math.unit
    if (lengthMatches.length > 1) {
      try {
        const units = lengthMatches.map(m => math.unit(m[0]));
        const baseUnit = units[0].formatUnits();
        const hasUnitMismatch = units.some(u => u.formatUnits() !== baseUnit);
        if (hasUnitMismatch) {
          knowns.hasUnitMismatch = true;
          knowns.unitMismatchType = 'LENGTH';
          knowns.normalizedLengths = units.map(u => ({
            original: u.toString(),
            normalized: u.to(baseUnit).toString(),
            numericValue: u.to(baseUnit).toNumber()
          }));
        }
      } catch (_) {}
    }
  }

  // Mass: 5 kg, 500 g, mass M
  const massMatch = text.match(/\bmass\s*(?:=|is|of)?\s*(\d+(?:\.\d+)?)\s*(kg|g|grams|slugs)?/i) ||
                    text.match(/\bm\s*=\s*(\d+(?:\.\d+)?)\s*(kg|g)?/i) ||
                    text.match(/\b(\d+(?:\.\d+)?)\s*(kg|g|grams|slugs)\b/i);
  if (massMatch) {
    knowns.mass = `${massMatch[1]} ${massMatch[2] || 'kg'}`.trim();
  }

  // Angle: 30 degrees, 45 deg, theta = 60
  const angleMatch = text.match(/(?:angle|theta|θ)\s*(?:=|is|of)?\s*(\d+(?:\.\d+)?)\s*(?:degrees|deg|°|rad|radians)?/i);
  if (angleMatch) {
    knowns.angle = `${angleMatch[1]} degrees`;
  }

  // Probabilities / Percentages: 70%, 2% defect, etc.
  const pcts = [...text.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map(m => parseFloat(m[1]));
  if (pcts.length > 0) {
    knowns.percentages = pcts.map(p => `${p}%`);
  }

  // Counts / Populations: 120 students, 72 passed
  const popMatch = text.match(/(\d+)\s+(?:students|items|people|trials|cases|bulbs|machines)/i);
  if (popMatch) {
    knowns.populationCount = parseInt(popMatch[1], 10);
  }

  return knowns;
}

/**
 * Extracts unknown / requested quantities from text.
 */
function extractUnknownQuantities(text) {
  const unknowns = [];
  const lower = text.toLowerCase();

  if (lower.includes('maximum area') || lower.includes('maximize the area')) unknowns.push('maximum_area', 'optimal_dimensions');
  if (lower.includes('probability that') || lower.includes('what is the probability')) unknowns.push('target_probability');
  if (lower.includes('flight time') || lower.includes('time of flight') || lower.includes('how long')) unknowns.push('time_of_flight');
  if (lower.includes('max height') || lower.includes('maximum height')) unknowns.push('maximum_height');
  if (lower.includes('range') || lower.includes('how far')) unknowns.push('horizontal_range');
  if (lower.includes('dimension') || lower.includes('dimensions')) unknowns.push('dimensions');
  if (lower.includes('solve for x') || lower.match(/\bfind x\b/i)) unknowns.push('variable_x');
  if (lower.includes('derivative') || lower.match(/d\/dx|dy\/dx/)) unknowns.push('derivative');
  if (lower.includes('integral') || lower.includes('anti-derivative')) unknowns.push('integral');
  if (lower.includes('limit') || lower.match(/lim\s*x\s*->/)) unknowns.push('limit');
  if (lower.includes('percentage') || lower.includes('what percentage')) unknowns.push('percentage');
  if (lower.includes('quadrant') || lower.includes('terminal side')) unknowns.push('quadrant_location');
  if (lower.includes('standard position')) unknowns.push('standard_position_angle');

  return unknowns;
}

/**
 * Extracts stated assumptions or boundary conditions.
 */
function extractAssumptionsAndConstraints(text) {
  const assumptions = [];
  const constraints = [];
  const lower = text.toLowerCase();

  // Angle/Trigonometry constraints
  if (lower.includes('without converting to degrees') || lower.includes('do not convert to degrees')) {
    constraints.push('Work purely in radian measure (do not convert to degrees)');
  }

  // Fencing constraints
  if (lower.includes('river') || lower.includes('three sides') || lower.includes('3 sides') || lower.includes('does not need fencing')) {
    constraints.push('Only 3 sides require fencing (2x + y = Perimeter)');
    assumptions.push('River forms a straight boundary');
  }

  // Physics assumptions
  if (lower.includes('projectile') || lower.includes('launched') || lower.includes('horizontal circle') || lower.includes('sphere')) {
    assumptions.push('Standard gravity g = 9.8 m/s^2 unless specified otherwise');
    if (!lower.includes('air resistance')) {
      assumptions.push('Neglect air resistance (ideal kinematic motion)');
    }
  }

  if (lower.includes('constant speed') && (lower.includes('circle') || lower.includes('circular'))) {
    constraints.push('Uniform circular motion: Speed v is constant, direction continuously rotates');
    constraints.push('Vertical equilibrium: Sigma Fy = 0');
    constraints.push('Radial dynamics: Sigma Fr = m * v^2 / r != 0');
  }

  if (lower.includes('bayes') || lower.includes('defect rate') || lower.includes('machine a')) {
    assumptions.push('Mutually exclusive and exhaustive source partitions');
  }

  const formatting = extractAnswerFormattingRequirements(text);
  if (formatting) {
    if (formatting.rounding) constraints.push(`Required precision: ${formatting.rounding.precisionName}`);
    if (formatting.significantFigures) constraints.push(`Required precision: ${formatting.significantFigures.description}`);
    if (formatting.exactRequired) constraints.push('Required format: exact expression (do not round)');
    if (formatting.requiredUnit) constraints.push(`Required units: ${formatting.requiredUnit}`);
  }
  return { assumptions, constraints };
}

/**
 * Main Problem Classification Function.
 * Returns structured classification representation.
 */
function extractAnswerFormattingRequirements(text) {
  if (!text || typeof text !== 'string') return null;
  const lower = text.toLowerCase();
  const reqs = {};

  if (/\b(?:round(?:\s+to)?|to)\s+(?:the\s+)?nearest\s+hundredth\b/i.test(lower) ||
      /\b(?:round(?:\s+to)?|to)\s+(?:two|2)\s+decimal\s+places?\b/i.test(lower)) {
    reqs.rounding = {
      type: 'DECIMAL_PLACES',
      precisionName: 'the nearest hundredth',
      decimalPlaces: 2
    };
  } else if (/\b(?:round(?:\s+to)?|to)\s+(?:the\s+)?nearest\s+tenth\b/i.test(lower) ||
             /\b(?:round(?:\s+to)?|to)\s+(?:one|1)\s+decimal\s+place\b/i.test(lower)) {
    reqs.rounding = {
      type: 'DECIMAL_PLACES',
      precisionName: 'the nearest tenth',
      decimalPlaces: 1
    };
  } else if (/\b(?:round(?:\s+to)?|to)\s+(?:the\s+)?nearest\s+thousandth\b/i.test(lower) ||
             /\b(?:round(?:\s+to)?|to)\s+(?:three|3)\s+decimal\s+places?\b/i.test(lower)) {
    reqs.rounding = {
      type: 'DECIMAL_PLACES',
      precisionName: 'the nearest thousandth',
      decimalPlaces: 3
    };
  } else if (/\b(?:round(?:\s+to)?|to)\s+(?:the\s+)?nearest\s+(?:integer|whole\s+number)\b/i.test(lower) ||
             /\b(?:round(?:\s+to)?|to)\s+0\s+decimal\s+places?\b/i.test(lower)) {
    reqs.rounding = {
      type: 'DECIMAL_PLACES',
      precisionName: 'the nearest integer',
      decimalPlaces: 0
    };
  } else {
    const genericDecMatch = lower.match(/\b(?:round(?:\s+to)?|to)\s+(\d+)\s+decimal\s+places?\b/i);
    if (genericDecMatch) {
      const places = parseInt(genericDecMatch[1], 10);
      reqs.rounding = {
        type: 'DECIMAL_PLACES',
        precisionName: `${places} decimal places`,
        decimalPlaces: places
      };
    }
  }

  const sigFigMatch = lower.match(/\b(?:to\s+)?(\d+)\s+significant\s+(?:figures?|digits?|figs?)\b/i);
  if (sigFigMatch) {
    const count = parseInt(sigFigMatch[1], 10);
    reqs.significantFigures = {
      count,
      description: `${count} significant figures`
    };
  }

  if (/\b(?:exact\s+(?:answer|value|expression|form)|give\s+(?:an\s+)?exact|do\s+not\s+round|in\s+terms\s+of\s+(?:pi|\u03C0)|simplest\s+radical\s+form)\b/i.test(lower)) {
    reqs.exactRequired = true;
    reqs.exactDescription = 'exact expression (do not round to decimal)';
  }

  const unitMatch = lower.match(/\b(?:in\s+units\s+of|with\s+units\s+of|expressed\s+in|(?:given|find|answer|side\s+[a-zA-Z])\s+in|in)\s+(meters?|centimeters?|seconds?|kilograms?|newtons?|joules?|radians?|degrees?)\b/i) ||
                    lower.match(/\b(?:in\s+units\s+of|with\s+units\s+of|expressed\s+in)\s+(m|cm|s|kg|n|j|rad|deg)\b/i);
  if (unitMatch && !lower.includes('assume that')) {
    const u = unitMatch[1].toLowerCase();
    reqs.requiredUnit = u;
  }

  if (/\b(?:as\s+a\s+(?:simplified\s+)?fraction|fraction\s+form|in\s+fraction\s+form)\b/i.test(lower)) {
    reqs.fractionRequired = true;
  }

  return Object.keys(reqs).length > 0 ? reqs : null;
}

function extractRightTriangleTarget(text) {
  if (!text || typeof text !== 'string') return null;
  const clean = text.replace(/[\r\n]+/g, ' ');

  // 1. Angle: "Angle A = 31.9" or "A = 31.9?" or "angle = 31.9"
  let angleDeg = null;
  const angleM = clean.match(/\b(?:angle\s*(?:[a-zA-Z]\b)?|[A-Z]\s*(?:=|is))\s*(\d+(?:\.\d+)?)\s*(?:\u00B0|deg|degrees)?\b/i) ||
                 clean.match(/\b(?:angle\s*([a-zA-Z])?\s*(?:=|is)?)\s*(\d+(?:\.\d+)?)/i);
  if (angleM) {
    const rawVal = !isNaN(Number(angleM[1])) ? angleM[1] : (angleM[2] || angleM[3]);
    angleDeg = parseFloat(rawVal);
  }

  // 2. Adjacent side: "adjacent side b = 28" or "adjacent = 28" or "b = 28"
  let adjVal = null;
  const adjM = clean.match(/\badjacent(?:\s*side)?(?:\s*[a-zA-Z])?\s*(?:=|is)?\s*(\d+(?:\.\d+)?)/i) ||
               clean.match(/\b(?:side\s+b|b)\s*(?:=|is)\s*(\d+(?:\.\d+)?)/i);
  if (adjM) adjVal = parseFloat(adjM[1]);

  // 3. Opposite side: "opposite side a = 15" or "opposite = 15" or "side a = 15" (DO NOT match "Angle A = ...")
  let oppVal = null;
  const oppM = clean.match(/\bopposite(?:\s*side)?(?:\s*[a-zA-Z])?\s*(?:=|is)?\s*(\d+(?:\.\d+)?)/i) ||
               clean.match(/(?<!angle\s*)\b(?:side\s+a)\s*(?:=|is)\s*(\d+(?:\.\d+)?)/i);
  if (oppM) {
    const candidateOpp = parseFloat(oppM[1]);
    if (isNaN(angleDeg) || Math.abs(candidateOpp - angleDeg) > 0.001) {
      oppVal = candidateOpp;
    }
  }

  // 4. Hypotenuse: "hypotenuse = 35" or "c = 35"
  let hypVal = null;
  const hypM = clean.match(/\bhypotenuse(?:\s*side)?(?:\s*[a-zA-Z])?\s*(?:=|is)?\s*(\d+(?:\.\d+)?)/i) ||
               clean.match(/\b(?:side\s+c|c)\s*(?:=|is)\s*(\d+(?:\.\d+)?)/i);
  if (hypM) hypVal = parseFloat(hypM[1]);

  if (angleDeg && adjVal && !oppVal) {
    const rad = angleDeg * Math.PI / 180;
    return {
      type: 'RIGHT_TRIANGLE_OPP',
      angleDeg,
      adjVal,
      targetValue: adjVal * Math.tan(rad),
      formula: `${adjVal} * tan(${angleDeg}\u00B0)`
    };
  }
  if (angleDeg && oppVal && !adjVal) {
    const rad = angleDeg * Math.PI / 180;
    return {
      type: 'RIGHT_TRIANGLE_ADJ',
      angleDeg,
      oppVal,
      targetValue: oppVal / Math.tan(rad),
      formula: `${oppVal} / tan(${angleDeg}\u00B0)`
    };
  }
  if (angleDeg && hypVal && !oppVal) {
    const rad = angleDeg * Math.PI / 180;
    return {
      type: 'RIGHT_TRIANGLE_OPP',
      angleDeg,
      hypVal,
      targetValue: hypVal * Math.sin(rad),
      formula: `${hypVal} * sin(${angleDeg}\u00B0)`
    };
  }
  if (adjVal && oppVal && !hypVal) {
    return {
      type: 'RIGHT_TRIANGLE_HYP',
      adjVal,
      oppVal,
      targetValue: Math.hypot(adjVal, oppVal),
      formula: `sqrt(${adjVal}^2 + ${oppVal}^2)`
    };
  }
  return null;
}

function normalizeMathSpellingTypos(str) {
  if (!str || typeof str !== 'string') return '';
  return transpileSpokenMath(canonicalizeStemTypos(str));
}

function classifyProblem(userText) {
  if (!userText || typeof userText !== 'string') {
    return {
      problemDomain: DOMAINS.UNKNOWN,
      problemSubtype: 'UNKNOWN',
      confidence: 'low',
      knownQuantities: {},
      unknownQuantities: [],
      assumptions: [],
      constraints: [],
      requiredMethod: 'General reasoning',
      specializedProtocol: PROTOCOLS.CONCEPTUAL,
      deterministicWorkAvailable: false,
      canShortCircuit: false
    };
  }

  const text = normalizeMathSpellingTypos(userText.trim());
  const lower = text.toLowerCase();

  const knowns = extractKnownQuantities(text);
  const unknowns = extractUnknownQuantities(text);
  const { assumptions, constraints } = extractAssumptionsAndConstraints(text);

  // -------------------------------------------------------------
  // 1. Pure Arithmetic Check (Instant Short-Circuit)
  // -------------------------------------------------------------
  const conceptualKeywords = /\b(explain|why|how come|student|machine|fence|river|sphere|projectile|string|angle|circle|proof|prove|derive|derivation|paradox|meaning|concept)\b/i;
  const hasConceptual = conceptualKeywords.test(text);

  const nonMathKeywords = lower
    .replace(/[-+*/^0-9.(),\s\n\r]/g, ' ')
    .replace(/\b(calculate|compute|evaluate|what|is|find|these|the|following|four|three|two|one|rates|rate|percentages|percentage|values|value|return|only|per|line|just|answer|percentages|fractions|decimals)\b/g, ' ')
    .trim();

  const isPureArithmetic = !hasConceptual && /\d/.test(text) && (
    nonMathKeywords.length === 0 ||
    /^(?:calculate|compute|evaluate|what is|find)?\s*[-+*/^0-9.(),\s\n\r]+$/i.test(text)
  );

  if (isPureArithmetic) {
    return {
      problemDomain: DOMAINS.ARITHMETIC,
      problemSubtype: 'PURE_CALCULATION',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: ['exact_value'],
      assumptions: ['Standard real arithmetic'],
      constraints: [],
      requiredMethod: 'Deterministic calculation engine',
      specializedProtocol: PROTOCOLS.ARITHMETIC,
      deterministicWorkAvailable: true,
      canShortCircuit: true
    };
  }

  // -------------------------------------------------------------
  // 2. Optimization / Calculus Extrema
  // -------------------------------------------------------------
  if (
    (lower.includes('maximize') || lower.includes('minimize') || lower.includes('maximum possible area') || lower.includes('optimal dimensions') || lower.includes('optimization')) &&
    (lower.includes('fencing') || lower.includes('area') || lower.includes('perimeter') || lower.includes('cost') || lower.includes('volume'))
  ) {
    return {
      problemDomain: DOMAINS.CALCULUS,
      problemSubtype: 'CONSTRAINED_OPTIMIZATION',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: unknowns.length > 0 ? unknowns : ['optimal_dimensions', 'max_area'],
      assumptions,
      constraints,
      requiredMethod: 'Constrained optimization (derivative stationary point f\'(x)=0 + second derivative test)',
      specializedProtocol: PROTOCOLS.OPTIMIZATION,
      deterministicWorkAvailable: true,
      canShortCircuit: false
    };
  }

  // -------------------------------------------------------------
  // 3. Bayes' Theorem / Inverse Probability
  // -------------------------------------------------------------
  if (
    (lower.includes('bayes') || (lower.includes('defect') && (lower.includes('machine a') || lower.includes('machine b')))) ||
    (lower.includes('probability') && lower.includes('came from') && lower.includes('given that'))
  ) {
    return {
      problemDomain: DOMAINS.PROBABILITY,
      problemSubtype: 'BAYES_INVERSE_PROBABILITY',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: unknowns.length > 0 ? unknowns : ['posterior_probability', 'reasoning_audit'],
      assumptions,
      constraints,
      requiredMethod: 'Bayes Theorem P(B|D) = P(D|B)*P(B) / [P(D|A)*P(A) + P(D|B)*P(B)]',
      specializedProtocol: PROTOCOLS.BAYES,
      deterministicWorkAvailable: true,
      canShortCircuit: false
    };
  }

  // -------------------------------------------------------------
  // 4. Simpson's Paradox / Subgroup Aggregation
  // -------------------------------------------------------------
  if (lower.includes('simpson') || (lower.includes('paradox') && lower.includes('aggregate')) || (lower.includes('subgroup') && lower.includes('reversal'))) {
    return {
      problemDomain: DOMAINS.STATISTICS,
      problemSubtype: 'SIMPSONS_PARADOX',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: unknowns,
      assumptions: ['Unequal subgroup allocation / confounding variable present'],
      constraints: [],
      requiredMethod: 'Subgroup aggregation weighting analysis',
      specializedProtocol: PROTOCOLS.SIMPSONS_PARADOX,
      deterministicWorkAvailable: false,
      canShortCircuit: false
    };
  }

  // -------------------------------------------------------------
  // 5. Physics: Circular Dynamics / Conical Pendulum / Forces
  // -------------------------------------------------------------
  if (
    (lower.includes('horizontal circle') || lower.includes('circular path') || lower.includes('centripetal')) &&
    (lower.includes('string') || lower.includes('sphere') || lower.includes('tension') || lower.includes('speed') || lower.includes('force'))
  ) {
    return {
      problemDomain: DOMAINS.PHYSICS,
      problemSubtype: 'CIRCULAR_DYNAMICS',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: unknowns.length > 0 ? unknowns : ['centripetal_force', 'tension_components', 'student_error_audit'],
      assumptions,
      constraints,
      requiredMethod: 'Newtonian 2D force decomposition & centripetal acceleration (Sigma Fr = m*v^2/R, Sigma Fy = 0)',
      specializedProtocol: PROTOCOLS.PHYSICS_CIRCULAR_DYNAMICS,
      deterministicWorkAvailable: false,
      canShortCircuit: false
    };
  }

  // -------------------------------------------------------------
  // 5z. Theoretical Mechanics & Relativity (Lagrangian / Hamiltonian / Geodesics / Metrics)
  // Must precede general algebra so metric line elements (ds^2 = ...) are never
  // classified as single-variable algebraic equations to solve.
  // -------------------------------------------------------------
  const isTheoreticalMechanics =
    /\b(?:schwarzschild|kerr\s+metric|geodesics?|lagrangian|euler[-\s]*lagrange|hamilton[-\s]*jacobi|hamiltonian\s+(?:formulation|mechanics|formalism)|photon\s+sphere|impact\s+parameter|killing\s+vectors?|christoffel|line\s+element|spacetime|general\s+relativity)\b/i.test(text) ||
    /(?:^|[^a-zA-Z])ds\s*(?:\^\s*\{?2\}?|²)\s*=/.test(text);
  if (isTheoreticalMechanics) {
    return {
      problemDomain: DOMAINS.PHYSICS,
      problemSubtype: 'THEORETICAL_MECHANICS_AND_RELATIVITY',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: unknowns,
      assumptions,
      constraints,
      requiredMethod: 'Analytical mechanics / geodesic derivation (Lagrangian, Hamiltonian, Hamilton-Jacobi, or Killing-vector methods)',
      specializedProtocol: PROTOCOLS.INTERDISCIPLINARY,
      deterministicWorkAvailable: false,
      canShortCircuit: false
    };
  }

  // -------------------------------------------------------------
  // 6. Physics: Kinematics, Projectile Motion & Dynamics
  // -------------------------------------------------------------
  if (
    ((lower.includes('projectile') || lower.includes('trajectory') || lower.includes('launched at') || lower.includes('free fall') ||
      lower.includes('travels at') || lower.includes('moving at') || lower.includes('moves at') || lower.includes('runs at') || lower.includes('walks at') || lower.includes('accelerates') || lower.includes('car travels')) &&
     (lower.includes('velocity') || lower.includes('speed') || lower.includes('height') || lower.includes('angle') || lower.includes('range') || lower.includes('how far') || lower.includes('m/s') || lower.includes('seconds'))) ||
    ((lower.includes('force') || lower.includes('mass') || lower.includes('newton')) &&
     (lower.includes('accelerates') || lower.includes('acceleration') || lower.includes('net force') || lower.includes('kg')))
  ) {
    return {
      problemDomain: DOMAINS.PHYSICS,
      problemSubtype: lower.includes('projectile') ? 'PROJECTILE_KINEMATICS' : (lower.includes('force') ? 'NEWTONIAN_DYNAMICS' : 'KINEMATICS'),
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: unknowns.length > 0 ? unknowns : (lower.includes('force') ? ['net_force'] : ['distance', 'time', 'velocity']),
      assumptions,
      constraints,
      requiredMethod: lower.includes('force') ? 'Newtonian Second Law (F = m*a)' : 'Kinematic motion equations (d = v*t or v = u + a*t)',
      specializedProtocol: PROTOCOLS.PHYSICS_KINEMATICS,
      deterministicWorkAvailable: true,
      canShortCircuit: false
    };
  }

  // -------------------------------------------------------------
  // 7. General Algebra & Equalities: Linear Equations, Equalities & Solving
  // -------------------------------------------------------------
  const cleanAlg = text.replace(/^(?:solve(?:\s+for\s+[a-zA-Z])?[:\s]+)/i, '').replace(/\s+for\s+[a-zA-Z]\s*$/i, '').trim();
  const isSimpleLinearEq = /^([-+]?\d*(?:\.\d+)?\s*\*?\s*[a-zA-Z]\s*[-+]\s*\d+(?:\.\d+)?\s*=\s*[-+]?\d+(?:\.\d+)?)$/i.test(cleanAlg) ||
                           /^([-+]?\d*(?:\.\d+)?\s*\*?\s*[a-zA-Z]\s*=\s*[-+]?\d+(?:\.\d+)?)$/i.test(cleanAlg);
  const embeddedLinearMatch = text.match(/[-+]?\d*(?:\.\d+)?\s*\*?\s*[a-zA-Z]\s*[-+]\s*\d+(?:\.\d+)?\s*=\s*[-+]?\d+(?:\.\d+)?/);
  const hasLinearContext = embeddedLinearMatch && (lower.includes('solve') || lower.includes('equation') || lower.includes('problem') || lower.includes('asks to'));
  if (isSimpleLinearEq || (lower.includes('solve for') && cleanAlg.includes('=')) || hasLinearContext) {
    return {
      problemDomain: DOMAINS.ALGEBRA,
      problemSubtype: 'LINEAR_EQUATION',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: ['variable_root'],
      assumptions: ['Linear algebraic equivalence'],
      constraints: [],
      requiredMethod: 'Algebraic isolation of variable',
      specializedProtocol: PROTOCOLS.ALGEBRA,
      deterministicWorkAvailable: true,
      canShortCircuit: isSimpleLinearEq && !hasConceptual
    };
  }

  // Check for general equations or mathematical equality propositions (e.g. 42*pi*/18 = 2*pi*, 2x + 4 = 12, etc.)
  const hasTrigRatioTokens = /\b(?:sin|cos|tan|sec|csc|cot|sine|cosine|tangent|secant|cosecant|cotangent|sohcahtoa)\b/i.test(text);
  const hasTrigContextTokens = /\b(?:sin|cos|tan|sec|csc|cot|sine|cosine|tangent|ratio|ratios|opposite|adjacent|hypotenuse|hypo|angle|theta|\/)\b/i.test(text) ||
                               /[θ\u03B8]/.test(text) || lower.includes('sin/cos');
  if (cleanAlg.includes('=') && !(hasTrigRatioTokens && hasTrigContextTokens)) {
    const eqParts = cleanAlg.split('=');
    if (eqParts.length === 2 && eqParts[0].trim() && eqParts[1].trim()) {
      const lhs = eqParts[0].trim();
      const rhs = eqParts[1].trim();
      const validMath = /^[-+*/^0-9.()\s\\a-zA-Zπ_]+$/;
      if (validMath.test(lhs) && validMath.test(rhs) && (/\d/.test(lhs) || /[a-zA-Zπ]/.test(lhs)) && (/\d/.test(rhs) || /[a-zA-Zπ]/.test(rhs))) {
        const lettersWithoutPi = cleanAlg.replace(/\\pi|π|pi/gi, '').match(/[a-zA-Z]/g) || [];
        if (lettersWithoutPi.length > 0) {
          return {
            problemDomain: DOMAINS.ALGEBRA,
            problemSubtype: 'ALGEBRAIC_EQUATION',
            confidence: 'high',
            knownQuantities: knowns,
            unknownQuantities: [...new Set(lettersWithoutPi)].map(v => `${v}_root`),
            assumptions: ['Algebraic equation equivalence'],
            constraints: [],
            requiredMethod: 'Symbolic equation solving',
            specializedProtocol: PROTOCOLS.ALGEBRA,
            deterministicWorkAvailable: true,
            canShortCircuit: false
          };
        } else {
          return {
            problemDomain: DOMAINS.ALGEBRA,
            problemSubtype: 'EQUALITY_VERIFICATION',
            confidence: 'high',
            knownQuantities: knowns,
            unknownQuantities: ['equality_truth_value', 'simplified_lhs', 'simplified_rhs'],
            assumptions: ['Mathematical proposition / equality verification'],
            constraints: [],
            requiredMethod: 'Independent simplification of left and right sides to evaluate equality',
            specializedProtocol: PROTOCOLS.EQUALITY_VERIFICATION,
            deterministicWorkAvailable: true,
            canShortCircuit: false
          };
        }
      }
    }
  }

  // -------------------------------------------------------------
  // 8. General Calculus: Derivatives, Integrals, Limits
  // -------------------------------------------------------------
  if (lower.includes('derivative') || lower.includes('differentiate') || lower.match(/\bd\/dx\b|\bdy\/dx\b/)) {
    return {
      problemDomain: DOMAINS.CALCULUS,
      problemSubtype: 'DERIVATIVE',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: ['derivative_function'],
      assumptions: ['Differentiability on domain'],
      constraints: [],
      requiredMethod: 'Calculus differentiation rules (power, product, quotient, chain rule)',
      specializedProtocol: PROTOCOLS.CALCULUS,
      deterministicWorkAvailable: true,
      canShortCircuit: false
    };
  }

  if (lower.includes('integral') || lower.includes('integrate') || lower.match(/\\int|\bint\b/)) {
    return {
      problemDomain: DOMAINS.CALCULUS,
      problemSubtype: 'INTEGRAL',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: ['anti_derivative_or_area'],
      assumptions: ['Integrability on interval'],
      constraints: [],
      requiredMethod: 'Integration techniques (substitution, parts, partial fractions)',
      specializedProtocol: PROTOCOLS.CALCULUS,
      deterministicWorkAvailable: true,
      canShortCircuit: false
    };
  }

  if (lower.includes('limit') || lower.match(/\blim\b|lim\s*x\s*->/)) {
    return {
      problemDomain: DOMAINS.CALCULUS,
      problemSubtype: 'LIMIT',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: ['limiting_value'],
      assumptions: ['Continuous approach along domain'],
      constraints: [],
      requiredMethod: 'Limit evaluation (direct substitution, factoring, L\'Hopital\'s Rule, squeeze theorem)',
      specializedProtocol: PROTOCOLS.CALCULUS,
      deterministicWorkAvailable: true,
      canShortCircuit: false
    };
  }

  // -------------------------------------------------------------
  // 9. General Linear Algebra & Matrices
  // -------------------------------------------------------------
  if (lower.includes('matrix') || lower.includes('matrices') || lower.includes('determinant') || lower.includes('eigenvalue')) {
    return {
      problemDomain: DOMAINS.LINEAR_ALGEBRA,
      problemSubtype: 'MATRIX_OPERATIONS',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: unknowns.length > 0 ? unknowns : ['matrix_result'],
      assumptions: ['Valid matrix dimensions'],
      constraints: [],
      requiredMethod: 'Linear algebra matrix algebra',
      specializedProtocol: PROTOCOLS.LINEAR_ALGEBRA,
      deterministicWorkAvailable: true,
      canShortCircuit: false
    };
  }

  // -------------------------------------------------------------
  // 10. Trigonometry vs. Euclidean Geometry (Strict Disambiguation)
  // -------------------------------------------------------------
  // CRITICAL: Distinguish trig equations ("Solve Cos(2x) = cos(x) + 1"),
  // trig identity proofs ("Prove (1 - cos(2x))/sin(2x) = tan(x)"),
  // trig identity conceptual/reference queries ("Pythagorean identities", "what about tangent?"),
  // trig simplifications ("Simplify sin^2(x)/(1 - cos(x))"), and right-triangle Euclidean geometry.
  const hasTrigRatioKeywords = /\b(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sine|cosine|tangent|secant|cosecant|cotangent|sohcahtoa)\b/i.test(text);
  const textNoAltMethod = text
    .replace(/\(Alternative method request:[\s\S]*?\)/gi, ' ')
    .replace(/\(Topic context:[\s\S]*?\)/gi, ' ')
    .trim();
  const hasTrigEquationEquals = hasTrigRatioKeywords && /(?<![<>!=])=(?!=)/.test(textNoAltMethod);

  const isTrigIdentityProofQuery =
    hasTrigEquationEquals &&
    !/\bsolve\b/i.test(textNoAltMethod) &&
    (
      /\b(?:prove|verify|show\s+that|establish|demonstrate|prove\s+or\s+disprove|is\s+the\s+following\s+an?\s+identity)\b/i.test(textNoAltMethod) ||
      /\b(?:an?\s+)?(?:trig(?:onometric)?\s+)?identity\b/i.test(textNoAltMethod)
    );

  if (isTrigIdentityProofQuery) {
    return {
      problemDomain: DOMAINS.TRIGONOMETRY,
      problemSubtype: 'TRIGONOMETRIC_IDENTITY_PROOF',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: unknowns.length > 0 ? unknowns : ['identity_verification'],
      assumptions: ['Trigonometric identity verification on natural domain (excluding division-by-zero poles where denominators vanish)'],
      constraints,
      requiredMethod: 'Step-by-step trigonometric identity transformation preserving all natural domain restrictions, or exact counterexample if the identity is false',
      specializedProtocol: PROTOCOLS.TRIGONOMETRY,
      deterministicWorkAvailable: true,
      canShortCircuit: false
    };
  }

  const isExplicitTrigIdentityQuery =
    !/\bsolve\b/i.test(textNoAltMethod) &&
    (
      /\(Topic context:\s*Pythagorean trigonometric identit/i.test(text) ||
      /\b(?:(?:pythagorean\s+)?(?:trigonometric|trig)\s+identit(?:y|ies)|pythagorean\s+identit(?:y|ies)|tangent\s+identit(?:y|ies)|cotangent\s+identit(?:y|ies)|secant\s+identit(?:y|ies)|cosecant\s+identit(?:y|ies)|quotient\s+identit(?:y|ies)|reciprocal\s+identit(?:y|ies)|double[-\s]angle\s+identit(?:y|ies)|half[-\s]angle\s+identit(?:y|ies)|cofunction\s+identit(?:y|ies))\b/i.test(textNoAltMethod) ||
      (/\bidentit(?:y|ies)\b/i.test(textNoAltMethod) && /\b(?:sin|cos|tan|sec|csc|cot|sine|cosine|tangent|secant|cosecant|cotangent|trig|trigonometric|angle)\b/i.test(textNoAltMethod)) ||
      /^(?:and\s+)?what\s+about\s+(?:for\s+)?(?:the\s+)?(?:tangent|cotangent|secant|cosecant|sine|cosine|tan|cot|sec|csc|sin|cos)\b[?!.]*$/i.test(textNoAltMethod.trim())
    );

  if (isExplicitTrigIdentityQuery) {
    const isSpecificNonPythagoreanFamily = /\b(?:double[-\s]angle|half[-\s]angle|sum[-\s]to[-\s]product|product[-\s]to[-\s]sum|angle[-\s](?:sum|difference)|cofunction|reciprocal|quotient)\b/i.test(textNoAltMethod) && !/\bpythagorean\b/i.test(textNoAltMethod);
    return {
      problemDomain: DOMAINS.TRIGONOMETRY,
      problemSubtype: 'TRIGONOMETRIC_IDENTITIES',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: unknowns.length > 0 ? unknowns : ['trigonometric_identities'],
      assumptions: isSpecificNonPythagoreanFamily
        ? ['Trigonometric identities evaluated on their natural domains (excluding division-by-zero poles)']
        : ['Fundamental Pythagorean trigonometric identities on their natural domains: sin^2(x) + cos^2(x) = 1, 1 + tan^2(x) = sec^2(x), 1 + cot^2(x) = csc^2(x)'],
      constraints,
      requiredMethod: isSpecificNonPythagoreanFamily
        ? 'Exact trigonometric identities and algebraic derivation preserving domain restrictions'
        : 'Trigonometric identities and algebraic derivation from sin^2(x) + cos^2(x) = 1',
      specializedProtocol: PROTOCOLS.TRIGONOMETRY,
      deterministicWorkAvailable: false,
      canShortCircuit: false
    };
  }

  const isTrigEquationQuery =
    hasTrigEquationEquals &&
    (
      /\bsolve\b/i.test(textNoAltMethod) ||
      /\b(?:find\s+(?:all\s+)?(?:the\s+)?(?:real\s+)?(?:solutions?|roots?|values?\s+of)|for\s+(?:0|[-+]?\d).*?(?:<=|<|≤).*?(?:2\s*\\?pi|360)|on\s+[\[\(]\s*0\s*,)/i.test(textNoAltMethod) ||
      !/\b(?:explain|what\s+is|define|list|show\s+me\s+all)\b/i.test(textNoAltMethod)
    );

  if (isTrigEquationQuery) {
    return {
      problemDomain: DOMAINS.TRIGONOMETRY,
      problemSubtype: 'TRIGONOMETRIC_EQUATION',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: unknowns.length > 0 ? unknowns : ['solution_set'],
      assumptions: ['Trigonometric functions evaluated in radians unless degrees are explicitly specified'],
      constraints,
      requiredMethod: 'Trigonometric identities, algebraic substitution/factoring, and exact general or interval solution sets',
      specializedProtocol: PROTOCOLS.TRIGONOMETRY,
      deterministicWorkAvailable: true,
      canShortCircuit: false
    };
  }

  const isTrigSimplificationQuery =
    hasTrigRatioKeywords &&
    !hasTrigEquationEquals &&
    /\b(?:simplify|rewrite|express\s+in\s+terms\s+of|expand|factor)\b/i.test(textNoAltMethod);

  if (isTrigSimplificationQuery) {
    return {
      problemDomain: DOMAINS.TRIGONOMETRY,
      problemSubtype: 'TRIGONOMETRIC_SIMPLIFICATION',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: unknowns.length > 0 ? unknowns : ['simplified_expression'],
      assumptions: ['Trigonometric simplification preserving original domain restrictions'],
      constraints,
      requiredMethod: 'Trigonometric identity simplification with explicit domain-restriction tracking',
      specializedProtocol: PROTOCOLS.TRIGONOMETRY,
      deterministicWorkAvailable: true,
      canShortCircuit: false
    };
  }

  // Euclidean & Right-Triangle Geometry (e.g. "What is a 3-4-5 triangle?", "Explain the Pythagorean theorem",
  // "Find the hypotenuse of a right triangle with legs 3 and 4")
  const isGeometricPythagoreanTheorem =
    /\bpythagorean\s+theorem\b/i.test(text) && !/\b(?:identit(?:y|ies)|trigonometric|trig)\b/i.test(text);
  const isNumericTripleTriangle =
    /\b\d+(?:\.\d+)?\s*[-,\s]\s*\d+(?:\.\d+)?\s*[-,\s]\s*\d+(?:\.\d+)?\s+(?:right\s+)?triangle\b/i.test(text);
  const isEuclideanGeometryProblem =
    isGeometricPythagoreanTheorem ||
    isNumericTripleTriangle ||
    (!hasTrigRatioKeywords && /\b(?:right\s+triangle|isosceles\s+triangle|equilateral\s+triangle|scalene\s+triangle|pythagorean\s+triple|hypotenuse|legs?\s+of\s+a\s+(?:right\s+)?triangle|perimeter\s+of\s+a\s+(?:triangle|rectangle|square|circle|polygon)|area\s+of\s+a\s+(?:triangle|rectangle|square|circle|trapezoid|polygon)|circumference\s+of\s+a\s+circle)\b/i.test(text));

  if (isEuclideanGeometryProblem) {
    return {
      problemDomain: DOMAINS.GEOMETRY,
      problemSubtype: isGeometricPythagoreanTheorem ? 'PYTHAGOREAN_THEOREM' : 'RIGHT_TRIANGLE_GEOMETRY',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: unknowns.length > 0 ? unknowns : (isGeometricPythagoreanTheorem ? ['pythagorean_theorem_explanation'] : ['geometric_properties']),
      assumptions: ['Euclidean plane geometry (a^2 + b^2 = c^2 for right triangles with legs a, b and hypotenuse c)'],
      constraints,
      requiredMethod: 'Euclidean geometry and the geometric Pythagorean theorem (a^2 + b^2 = c^2)',
      specializedProtocol: PROTOCOLS.GEOMETRY,
      deterministicWorkAvailable: isNumericTripleTriangle,
      canShortCircuit: false
    };
  }

  const hasTrigContext = /\b(?:sin|cos|tan|sec|csc|cot|sine|cosine|tangent|ratio|ratios|opposite|adjacent|hypotenuse|hypo|angle|theta|\/)\b/i.test(text) ||
                         /[θ\u03B8]/.test(text) || lower.includes('sin/cos');
  const isTrigProblem = lower.includes('trigonometry') || lower.includes('trigonometric') || lower.includes('sin^2') || lower.includes('cos^2') || lower.includes('tan^2') || lower.includes('sec^2') || lower.includes('csc^2') || lower.includes('cot^2') || lower.includes('unit circle') ||
    (/\bangle\b/i.test(lower) && /\b(?:adjacent|opposite|hypotenuse)\b/i.test(lower)) ||
    (hasTrigRatioKeywords && (hasTrigContext || lower.includes('triangle') || lower.includes('hypo') || lower.includes('opp') || lower.includes('adj') || lower.includes('identit'))) ||
    (lower.includes('triangle') && (lower.includes('sine') || lower.includes('cosine') || lower.includes('tangent'))) ||
    ((lower.includes('arc') || lower.includes('central angle') || lower.includes('radian')) && (lower.includes('circle') || lower.includes('radius') || lower.includes('intercepts'))) ||
    (lower.includes('standard position') || (lower.includes('quadrant') && (lower.includes('angle') || lower.includes('terminal side') || lower.includes('π') || lower.includes('pi') || lower.includes('degrees'))));

  if (isTrigProblem) {
    const isAngleStandardPos = lower.includes('standard position') || lower.includes('quadrant') || lower.includes('terminal side');
    const isArcLengthProblem = /\b(?:arc\s*length|arc|sector|central\s+angle|intercepts|radius|circle)\b/i.test(text);
    return {
      problemDomain: DOMAINS.TRIGONOMETRY,
      problemSubtype: isAngleStandardPos ? 'ANGLE_STANDARD_POSITION' : 'TRIGONOMETRIC_RELATIONS',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: unknowns,
      assumptions: isAngleStandardPos
        ? ['Angle in standard position with initial side along positive x-axis']
        : (isArcLengthProblem
          ? ['Euclidean plane geometry & circular trigonometry ($s = r\\theta$, with $\\theta$ in radians)']
          : ['Trigonometric functions evaluated in radians unless degrees are explicitly specified']),
      constraints,
      requiredMethod: isAngleStandardPos
        ? 'Coterminal angle reduction and quadrant determination'
        : (isArcLengthProblem
          ? 'Circular arc-length and angle relationships ($s = r\\theta$)'
          : 'Trigonometric identities and exact angle evaluations'),
      specializedProtocol: PROTOCOLS.TRIGONOMETRY,
      deterministicWorkAvailable: true,
      canShortCircuit: false
    };
  }

  // -------------------------------------------------------------
  // 11. Subject Drift / Purely Off-Topic Detection (Priority 5)
  // -------------------------------------------------------------
  const offTopicPatterns = [
    /\b(what is your favorite (?:color|food|movie|song|video game|animal|pizza|topping|book|band))\b/i,
    /\b(who is (?:taylor swift|beyonce|elon musk|messi|ronaldo|lebron|drake))\b/i,
    /\b(tell me a joke|tell me a story|write a poem|write a song|write a story)\b/i,
    /\b(how to bake|how to cook|recipe for|best pizza|best burger)\b/i,
    /\b(weather today|what should i wear|play a game with me)\b/i,
    /\b(what do you think about (?:politics|elections|presidents))\b/i
  ];
  const hasMathPhysicsTokens = /\b(math|physics|equation|formula|solve|calculate|derivative|integral|vector|angle|gravity|velocity|force|energy|speed|acceleration|number|function|graph|fraction|percentage|ratio|matrix|determinant|triangle|circle|sphere|pendulum|probability|statistics|mean|median|mode)\b/i.test(text) ||
                               /[+\-*/=^<>]/.test(text) || /\d/.test(text);

  const isOffTopic = offTopicPatterns.some(p => p.test(text)) && !hasMathPhysicsTokens;
  if (isOffTopic) {
    return {
      problemDomain: DOMAINS.OFF_TOPIC,
      problemSubtype: 'CASUAL_OR_UNRELATED',
      confidence: 'high',
      knownQuantities: {},
      unknownQuantities: [],
      assumptions: [],
      constraints: [],
      requiredMethod: 'Gentle, warm redirection back to mathematics or physics study',
      specializedProtocol: PROTOCOLS.OFF_TOPIC_REDIRECT,
      deterministicWorkAvailable: false,
      canShortCircuit: false
    };
  }

  // -------------------------------------------------------------
  // 12. Conceptual / Direct Inquiry
  // -------------------------------------------------------------
  if (lower.includes('what is') || lower.includes('explain') || lower.includes('difference between') || lower.includes('why is')) {
    return {
      problemDomain: DOMAINS.CONCEPTUAL,
      problemSubtype: 'CONCEPTUAL_EXPLANATION',
      confidence: 'medium',
      knownQuantities: knowns,
      unknownQuantities: unknowns,
      assumptions: [],
      constraints: [],
      requiredMethod: 'Socratic pedagogical conceptual explanation',
      specializedProtocol: PROTOCOLS.CONCEPTUAL,
      deterministicWorkAvailable: false,
      canShortCircuit: false
    };
  }

  // -------------------------------------------------------------
  // 13. Interdisciplinary Applied Mathematics
  // -------------------------------------------------------------
  const interdisciplinaryMarkers = /\b(basketball|trajectory of a (?:baseball|ball|shot)|projectile of a|rocket|orbit|population growth|half[- ]life|radioactive decay|compound interest|mortgage|cryptography|rsa|dna sequence|quantum|circuit|voltage|resistor|kinetic energy of|momentum of)\b/i;
  if (interdisciplinaryMarkers.test(text)) {
    return {
      problemDomain: DOMAINS.INTERDISCIPLINARY,
      problemSubtype: 'APPLIED_MATHEMATICAL_MODEL',
      confidence: 'high',
      knownQuantities: knowns,
      unknownQuantities: unknowns,
      assumptions: ['Physical / mathematical modeling principles apply'],
      constraints: [],
      requiredMethod: 'Model applied phenomenon through formal mathematical and physical equations',
      specializedProtocol: PROTOCOLS.INTERDISCIPLINARY,
      deterministicWorkAvailable: true,
      canShortCircuit: false
    };
  }

  // -------------------------------------------------------------
  // 14. Fallback / Mixed / Unknown
  // -------------------------------------------------------------
  return {
    problemDomain: DOMAINS.UNKNOWN,
    problemSubtype: 'GENERAL_REASONING',
    confidence: 'low',
    knownQuantities: knowns,
    unknownQuantities: unknowns,
    assumptions: [],
    constraints: [],
    requiredMethod: 'General mathematical and physical reasoning',
    specializedProtocol: PROTOCOLS.CONCEPTUAL,
    deterministicWorkAvailable: false,
    canShortCircuit: false
  };
}

module.exports = {
  DOMAINS,
  PROTOCOLS,
  classifyProblem,
  extractKnownQuantities,
  extractUnknownQuantities,
  extractAssumptionsAndConstraints,
  extractAnswerFormattingRequirements,
  extractRightTriangleTarget
};
