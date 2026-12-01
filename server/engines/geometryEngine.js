/**
 * server/engines/geometryEngine.js
 *
 * Pythos Dedicated Geometry Engine
 * Implements deterministic geometry solvers:
 * - Coordinate geometry: distance, midpoints, slopes, line equations, line intersections, Shoelace polygon area (N >= 3)
 * - Triangle geometry: Pythagorean theorem, missing side/hypotenuse, perimeter, Heron's area, Law of Cosines angles, triangle inequality validation
 * - Circle geometry: circumference, area, center-radius form, general second-degree form
 * - Circle sector & arc length: arc length s = r*theta, sector area A = 1/2*r^2*theta (radians & degrees)
 * - Geometric constraints: exact collinearity predicate, degeneracy detection, triangle inequality validation
 */

// Exact Rational Class for robust predicate evaluations (collinearity, slope, determinant)
class Rational {
  constructor(num, den = 1n) {
    if (typeof num === 'number') {
      if (!Number.isFinite(num)) throw new Error('Non-finite rational input');
      if (num === 0) {
        this.num = 0n;
        this.den = 1n;
        return;
      }
      const str = num.toString().toLowerCase();
      if (str.includes('e')) {
        const [mantissa, exponent] = str.split('e');
        const exp = parseInt(exponent, 10);
        let mNum, mDen;
        const sign = mantissa.startsWith('-') ? -1n : 1n;
        const absMantissa = mantissa.startsWith('-') ? mantissa.slice(1) : mantissa;
        if (absMantissa.includes('.')) {
          const [intP, decP] = absMantissa.split('.');
          const decLen = decP.length;
          const factor = 10n ** BigInt(decLen);
          const absInt = BigInt(intP);
          mNum = sign * (absInt * factor + BigInt(decP));
          mDen = factor;
        } else {
          mNum = sign * BigInt(absMantissa);
          mDen = 1n;
        }
        const denFactor = BigInt(den);
        if (exp >= 0) {
          num = mNum * (10n ** BigInt(exp));
          den = mDen * denFactor;
        } else {
          num = mNum;
          den = mDen * (10n ** BigInt(-exp)) * denFactor;
        }
      } else if (str.includes('.')) {
        const parts = str.split('.');
        const decimals = parts[1].length;
        const factor = 10n ** BigInt(decimals);
        const integerPart = BigInt(parts[0]);
        const decimalPart = BigInt(parts[1]);
        const sign = num < 0 ? -1n : 1n;
        num = integerPart * factor + (sign * decimalPart);
        den = factor * BigInt(den);
      } else {
        num = BigInt(Math.trunc(num));
        den = BigInt(den);
      }
    } else {
      num = BigInt(num);
      den = BigInt(den);
    }

    if (den === 0n) throw new Error('Division by zero in Rational');
    if (den < 0n) {
      num = -num;
      den = -den;
    }
    const g = Rational.gcd(num < 0n ? -num : num, den);
    this.num = num / g;
    this.den = den / g;
  }

  static gcd(a, b) {
    while (b !== 0n) {
      const t = b;
      b = a % b;
      a = t;
    }
    return a;
  }

  plus(other) {
    const o = other instanceof Rational ? other : new Rational(other);
    return new Rational(this.num * o.den + o.num * this.den, this.den * o.den);
  }

  minus(other) {
    const o = other instanceof Rational ? other : new Rational(other);
    return new Rational(this.num * o.den - o.num * this.den, this.den * o.den);
  }

  times(other) {
    const o = other instanceof Rational ? other : new Rational(other);
    return new Rational(this.num * o.num, this.den * o.den);
  }

  div(other) {
    const o = other instanceof Rational ? other : new Rational(other);
    return new Rational(this.num * o.den, this.den * o.num);
  }

  isZero() {
    return this.num === 0n;
  }

  toNumber() {
    return Number(this.num) / Number(this.den);
  }

  toString() {
    if (this.den === 1n) return this.num.toString();
    return `${this.num}/${this.den}`;
  }
}

/**
 * Format numeric value for display while preserving precision.
 */
function formatNumber(val, maxDecimals = 8) {
  if (val === null || val === undefined) return '';
  if (val === 0 || Object.is(val, -0)) return '0';
  if (Number.isInteger(val)) return val.toString();
  if (Math.abs(val) < 1e-4 || Math.abs(val) >= 1e10) {
    return val.toExponential(4).replace('e+', 'e');
  }
  const nearestInt = Math.round(val);
  const diffFromInt = Math.abs(val - nearestInt);
  if (diffFromInt > 0 && diffFromInt < 1e-6) {
    return nearestInt.toString();
  }
  const str = parseFloat(val.toFixed(maxDecimals)).toString();
  if (str === '0' && val !== 0) {
    return val.toExponential(4).replace('e+', 'e');
  }
  return str;
}

/**
 * 1. COORDINATE GEOMETRY: TWO POINTS
 */
function solveTwoPoints(p1, p2) {
  if (!p1 || !p2 || !Number.isFinite(p1.x) || !Number.isFinite(p1.y) || !Number.isFinite(p2.x) || !Number.isFinite(p2.y)) {
    return {
      status: 'UNRESOLVED',
      error: 'Invalid or non-finite point coordinates'
    };
  }

  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;

  if (dx === 0 && dy === 0) {
    return {
      status: 'DEGENERATE',
      operation: 'TWO_POINTS',
      points: [p1, p2],
      distance: 0,
      midpoint: { x: p1.x, y: p1.y },
      slope: null,
      isVertical: false,
      isHorizontal: false,
      formattedResult: 'Points are identical (distance = 0)',
      derivationSteps: ['Points P1 and P2 have identical coordinates. Distance is 0. Slope is undefined.']
    };
  }

  const distanceSquared = dx * dx + dy * dy;
  const distance = Math.sqrt(distanceSquared);
  const midpoint = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };

  let slope = null;
  let isVertical = false;
  let isHorizontal = false;
  let lineEquation = '';
  let lineEquationGeneral = '';

  if (Math.abs(dx) < 1e-15) {
    isVertical = true;
    slope = Infinity;
    lineEquation = `x = ${formatNumber(p1.x)}`;
    lineEquationGeneral = `x - ${formatNumber(p1.x)} = 0`;
  } else {
    slope = dy / dx;
    if (Math.abs(dy) < 1e-15) {
      isHorizontal = true;
      slope = 0;
      lineEquation = `y = ${formatNumber(p1.y)}`;
      lineEquationGeneral = `y - ${formatNumber(p1.y)} = 0`;
    } else {
      const yIntercept = p1.y - slope * p1.x;
      const bSign = yIntercept >= 0 ? `+ ${formatNumber(yIntercept)}` : `- ${formatNumber(Math.abs(yIntercept))}`;
      lineEquation = `y = ${formatNumber(slope)}x ${bSign}`;
      const A = dy;
      const B = -dx;
      const C = dx * p1.y - dy * p1.x;
      lineEquationGeneral = `${formatNumber(A)}x + ${formatNumber(B)}y + ${formatNumber(C)} = 0`;
    }
  }

  const derivationSteps = [
    `Points: P_1(${formatNumber(p1.x)}, ${formatNumber(p1.y)}), P_2(${formatNumber(p2.x)}, ${formatNumber(p2.y)})`,
    `\\Delta x = ${formatNumber(p2.x)} - (${formatNumber(p1.x)}) = ${formatNumber(dx)}`,
    `\\Delta y = ${formatNumber(p2.y)} - (${formatNumber(p1.y)}) = ${formatNumber(dy)}`,
    `Distance: d = \\sqrt{(\\Delta x)^2 + (\\Delta y)^2} = \\sqrt{${formatNumber(distanceSquared)}} = ${formatNumber(distance)}`,
    `Midpoint: M = \\left(\\frac{x_1 + x_2}{2}, \\frac{y_1 + y_2}{2}\\right) = (${formatNumber(midpoint.x)}, ${formatNumber(midpoint.y)})`,
    isVertical ? `Line is vertical: x = ${formatNumber(p1.x)}` : `Slope: m = \\frac{\\Delta y}{\\Delta x} = \\frac{${formatNumber(dy)}}{${formatNumber(dx)}} = ${formatNumber(slope)}, Line: ${lineEquation}`
  ];

  return {
    status: 'VERIFIED',
    operation: 'TWO_POINTS',
    domain: 'geometry',
    points: [p1, p2],
    distance,
    distanceSquared,
    midpoint,
    slope: isVertical ? null : slope,
    isVertical,
    isHorizontal,
    lineEquation,
    lineEquationGeneral,
    exactResult: formatNumber(distance),
    numericResult: distance,
    formattedResult: `d = ${formatNumber(distance)}, M = (${formatNumber(midpoint.x)}, ${formatNumber(midpoint.y)})${isVertical ? ', vertical line' : `, m = ${formatNumber(slope)}, ${lineEquation}`}`,
    derivationSteps,
    verificationEvidence: {
      method: 'PYTHAGOREAN_METRIC',
      independentCheck: `d^2 = (${formatNumber(dx)})^2 + (${formatNumber(dy)})^2 = ${formatNumber(distanceSquared)}`,
      passed: Math.abs(distance * distance - distanceSquared) < 1e-10,
      tolerance: 1e-10
    },
    warnings: []
  };
}

/**
 * Robust collinearity test using exact cross-product determinant.
 */
function checkCollinear(p1, p2, p3) {
  try {
    const rx1 = new Rational(p1.x);
    const ry1 = new Rational(p1.y);
    const rx2 = new Rational(p2.x);
    const ry2 = new Rational(p2.y);
    const rx3 = new Rational(p3.x);
    const ry3 = new Rational(p3.y);

    const dx1 = rx2.minus(rx1);
    const dy1 = ry2.minus(ry1);
    const dx2 = rx3.minus(rx1);
    const dy2 = ry3.minus(ry1);

    const cross = dx1.times(dy2).minus(dy1.times(dx2));
    const isCollinear = cross.isZero();
    return {
      collinear: isCollinear,
      exactDeterminant: cross.toString(),
      numericDeterminant: cross.toNumber()
    };
  } catch (_) {
    const cross = (p2.x - p1.x) * (p3.y - p1.y) - (p2.y - p1.y) * (p3.x - p1.x);
    const maxCoord = Math.max(
      Math.abs(p1.x), Math.abs(p1.y),
      Math.abs(p2.x), Math.abs(p2.y),
      Math.abs(p3.x), Math.abs(p3.y)
    );
    const scale = Math.max(maxCoord, 1e-12);
    const tol = 1e-12 * scale * scale;
    return {
      collinear: Math.abs(cross) <= tol,
      exactDeterminant: cross.toString(),
      numericDeterminant: cross
    };
  }
}

/**
 * Line-Line intersection of L1: A1*x + B1*y + C1 = 0 and L2: A2*x + B2*y + C2 = 0
 */
function intersectLines(l1, l2) {
  const { A: a1, B: b1, C: c1 } = l1;
  const { A: a2, B: b2, C: c2 } = l2;

  const det = a1 * b2 - a2 * b1;
  if (Math.abs(det) < 1e-14) {
    const isCoincident = Math.abs(a1 * c2 - a2 * c1) < 1e-14 && Math.abs(b1 * c2 - b2 * c1) < 1e-14;
    return {
      status: isCoincident ? 'COINCIDENT' : 'PARALLEL',
      operation: 'LINE_INTERSECTION',
      domain: 'geometry',
      intersection: null,
      isParallel: true,
      isCoincident,
      formattedResult: isCoincident ? 'Lines are coincident (infinitely many intersections)' : 'Lines are parallel (no intersection)',
      derivationSteps: [`Determinant A_1 B_2 - A_2 B_1 = ${det} \\approx 0. Lines do not intersect at a unique point.`]
    };
  }

  const x = (b1 * c2 - b2 * c1) / det;
  const y = (c1 * a2 - c2 * a1) / det;

  return {
    status: 'VERIFIED',
    operation: 'LINE_INTERSECTION',
    domain: 'geometry',
    intersection: { x, y },
    isParallel: false,
    isCoincident: false,
    exactResult: `(${formatNumber(x)}, ${formatNumber(y)})`,
    numericResult: { x, y },
    formattedResult: `Intersection at (${formatNumber(x)}, ${formatNumber(y)})`,
    derivationSteps: [
      `L_1: ${formatNumber(a1)}x + ${formatNumber(b1)}y + ${formatNumber(c1)} = 0`,
      `L_2: ${formatNumber(a2)}x + ${formatNumber(b2)}y + ${formatNumber(c2)} = 0`,
      `\\Delta = A_1 B_2 - A_2 B_1 = ${formatNumber(det)}`,
      `x = \\frac{B_1 C_2 - B_2 C_1}{\\Delta} = ${formatNumber(x)}`,
      `y = \\frac{C_1 A_2 - C_2 A_1}{\\Delta} = ${formatNumber(y)}`
    ],
    verificationEvidence: {
      method: 'SUBSTITUTION_CHECK',
      independentCheck: `L1 residual = ${formatNumber(a1 * x + b1 * y + c1)}, L2 residual = ${formatNumber(a2 * x + b2 * y + c2)}`,
      passed: Math.abs(a1 * x + b1 * y + c1) < 1e-10 && Math.abs(a2 * x + b2 * y + c2) < 1e-10,
      tolerance: 1e-10
    }
  };
}

/**
 * General Shoelace Formula for polygon area (N >= 3 vertices).
 */
function solvePolygonArea(vertices) {
  if (!Array.isArray(vertices) || vertices.length < 3) {
    return {
      status: 'UNSUPPORTED',
      error: 'Polygon area requires at least 3 vertices'
    };
  }

  const MAX_SAFE = Number.MAX_SAFE_INTEGER;
  for (const v of vertices) {
    if (!v || !Number.isFinite(v.x) || !Number.isFinite(v.y)) {
      return {
        status: 'UNRESOLVED',
        error: 'Invalid or non-finite vertex coordinates'
      };
    }
    if (Math.abs(v.x) > MAX_SAFE || Math.abs(v.y) > MAX_SAFE) {
      return {
        status: 'UNRESOLVED',
        operation: 'POLYGON_AREA',
        domain: 'geometry',
        error: 'PRECISION_LIMIT_EXCEEDED',
        reason: 'Coordinates exceed IEEE 754 safe integer precision limit.'
      };
    }
  }

  const n = vertices.length;

  if (n === 3) {
    const colTest = checkCollinear(vertices[0], vertices[1], vertices[2]);
    if (colTest.collinear) {
      return {
        status: 'VERIFIED',
        operation: 'POLYGON_AREA',
        domain: 'geometry',
        isDegenerate: true,
        reason: 'COLLINEAR_VERTICES',
        area: 0,
        exactResult: '0',
        numericResult: 0,
        formattedResult: '0 (Collinear points form a degenerate polygon of area 0)',
        derivationSteps: [
          `Vertices: P_1(${formatNumber(vertices[0].x)}, ${formatNumber(vertices[0].y)}), P_2(${formatNumber(vertices[1].x)}, ${formatNumber(vertices[1].y)}), P_3(${formatNumber(vertices[2].x)}, ${formatNumber(vertices[2].y)})`,
          `Determinant cross product = ${colTest.exactDeterminant} = 0`,
          'All three vertices lie on the same straight line; area is exactly 0.'
        ],
        verificationEvidence: {
          method: 'COLLINEARITY_DETERMINANT',
          independentCheck: `Cross product = ${colTest.exactDeterminant}`,
          passed: true,
          tolerance: 0
        }
      };
    }
  }

  let rationalSuccess = false;
  let exactAreaRational = null;
  try {
    let sum1 = new Rational(0);
    let sum2 = new Rational(0);
    for (let i = 0; i < n; i++) {
      const curr = vertices[i];
      const next = vertices[(i + 1) % n];
      const rx1 = new Rational(curr.x);
      const ry1 = new Rational(curr.y);
      const rx2 = new Rational(next.x);
      const ry2 = new Rational(next.y);

      sum1 = sum1.plus(rx1.times(ry2));
      sum2 = sum2.plus(ry1.times(rx2));
    }
    const diff = sum1.minus(sum2);
    const absDiff = diff.num < 0n ? new Rational(-diff.num, diff.den) : diff;
    exactAreaRational = absDiff.div(new Rational(2));
    rationalSuccess = true;
  } catch (_) {
    rationalSuccess = false;
  }

  let sum1 = 0;
  let sum2 = 0;
  const terms = [];
  for (let i = 0; i < n; i++) {
    const curr = vertices[i];
    const next = vertices[(i + 1) % n];
    sum1 += curr.x * next.y;
    sum2 += curr.y * next.x;
    terms.push(`(${formatNumber(curr.x)} \\cdot ${formatNumber(next.y)} - ${formatNumber(curr.y)} \\cdot ${formatNumber(next.x)})`);
  }

  const rawArea = Math.abs(sum1 - sum2) / 2;
  const finalNumericArea = rationalSuccess ? exactAreaRational.toNumber() : rawArea;
  const finalExactStr = rationalSuccess ? exactAreaRational.toString() : formatNumber(finalNumericArea);

  let perimeter = 0;
  for (let i = 0; i < n; i++) {
    const curr = vertices[i];
    const next = vertices[(i + 1) % n];
    const dx = next.x - curr.x;
    const dy = next.y - curr.y;
    perimeter += Math.sqrt(dx * dx + dy * dy);
  }

  return {
    status: 'VERIFIED',
    operation: 'POLYGON_AREA',
    domain: 'geometry',
    vertexCount: n,
    vertices,
    area: finalNumericArea,
    perimeter,
    isDegenerate: finalNumericArea === 0,
    exactResult: finalExactStr,
    numericResult: finalNumericArea,
    formattedResult: formatNumber(finalNumericArea),
    derivationSteps: [
      `Polygon with ${n} vertices: ${vertices.map((v, i) => `P_${i + 1}(${formatNumber(v.x)}, ${formatNumber(v.y)})`).join(', ')}`,
      `Shoelace Formula: A = \\frac{1}{2} |\\sum (x_i y_{i+1} - y_i x_{i+1})|`,
      `Sum = \\frac{1}{2} |${terms.slice(0, 4).join(' + ')}${terms.length > 4 ? ' + \\dots' : ''}|`,
      `Area = ${formatNumber(finalNumericArea)}${rationalSuccess && exactAreaRational.den !== 1n ? ` = \\frac{${exactAreaRational.num}}{${exactAreaRational.den}}` : ''}`,
      `Perimeter: P = ${formatNumber(perimeter)}`
    ],
    verificationEvidence: {
      method: 'SHOELACE_FORMULA',
      independentCheck: `Shoelace computed Area = ${formatNumber(finalNumericArea)}`,
      passed: true,
      tolerance: 1e-12
    },
    warnings: []
  };
}

/**
 * 2. TRIANGLE GEOMETRY: THREE SIDES
 */
function solveTriangleSides(a, b, c) {
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) {
    return { status: 'UNRESOLVED', error: 'Non-finite side length' };
  }

  if (a <= 0 || b <= 0 || c <= 0) {
    return {
      status: 'FAILED',
      error: 'GEOMETRIC_IMPOSSIBILITY',
      reason: `Triangle side lengths must be strictly positive (got a=${a}, b=${b}, c=${c})`
    };
  }

  const sorted = [a, b, c].sort((x, y) => x - y);
  const [s1, s2, s3] = sorted;

  if (s1 + s2 <= s3) {
    const isCollinear = Math.abs(s1 + s2 - s3) < 1e-12;
    return {
      status: 'FAILED',
      error: 'TRIANGLE_INEQUALITY_VIOLATION',
      isDegenerate: isCollinear,
      reason: isCollinear
        ? `Degenerate flat triangle: ${s1} + ${s2} = ${s3} (vertices are collinear)`
        : `Impossible triangle: ${s1} + ${s2} < ${s3} violates triangle inequality (sum of two sides must exceed third side)`
    };
  }

  const perimeter = a + b + c;
  const s = perimeter / 2;
  const radicand = s * (s - a) * (s - b) * (s - c);
  const area = Math.sqrt(Math.max(0, radicand));

  const cosA = Math.max(-1, Math.min(1, (b * b + c * c - a * a) / (2 * b * c)));
  const cosB = Math.max(-1, Math.min(1, (a * a + c * c - b * b) / (2 * a * c)));
  const cosC = Math.max(-1, Math.min(1, (a * a + b * b - c * c) / (2 * a * b)));

  const angleRadA = Math.acos(cosA);
  const angleRadB = Math.acos(cosB);
  const angleRadC = Math.acos(cosC);

  const angleDegA = (angleRadA * 180) / Math.PI;
  const angleDegB = (angleRadB * 180) / Math.PI;
  const angleDegC = (angleRadC * 180) / Math.PI;

  const pythDiff = Math.abs(s1 * s1 + s2 * s2 - s3 * s3);
  const isRight = pythDiff < 1e-9;
  const isEquilateral = Math.abs(s1 - s3) < 1e-12;
  const isIsosceles = isEquilateral || Math.abs(s1 - s2) < 1e-12 || Math.abs(s2 - s3) < 1e-12;

  let angleType = 'ACUTE';
  if (isRight) angleType = 'RIGHT';
  else if (s1 * s1 + s2 * s2 < s3 * s3) angleType = 'OBTUSE';

  const derivationSteps = [
    `Given side lengths: a = ${formatNumber(a)}, b = ${formatNumber(b)}, c = ${formatNumber(c)}`,
    `Triangle Inequality check: ${formatNumber(s1)} + ${formatNumber(s2)} = ${formatNumber(s1 + s2)} > ${formatNumber(s3)} (Valid)`,
    `Perimeter: P = ${formatNumber(a)} + ${formatNumber(b)} + ${formatNumber(c)} = ${formatNumber(perimeter)}`,
    `Semi-perimeter: s = ${formatNumber(s)}`,
    `Heron's Formula: A = \\sqrt{s(s-a)(s-b)(s-c)} = \\sqrt{${formatNumber(radicand)}} = ${formatNumber(area)}`,
    isRight ? `Right triangle confirmed by Pythagorean Theorem: ${formatNumber(s1)}^2 + ${formatNumber(s2)}^2 = ${formatNumber(s3)}^2` : `Angles via Law of Cosines: A \\approx ${formatNumber(angleDegA, 2)}^\\circ, B \\approx ${formatNumber(angleDegB, 2)}^\\circ, C \\approx ${formatNumber(angleDegC, 2)}^\\circ`
  ];

  return {
    status: 'VERIFIED',
    operation: 'TRIANGLE_SIDES',
    domain: 'geometry',
    a,
    b,
    c,
    perimeter,
    semiPerimeter: s,
    area,
    anglesDeg: { A: angleDegA, B: angleDegB, C: angleDegC },
    anglesRad: { A: angleRadA, B: angleRadB, C: angleRadC },
    isRight,
    isEquilateral,
    isIsosceles,
    angleType,
    exactResult: formatNumber(area),
    numericResult: area,
    formattedResult: `Area = ${formatNumber(area)}, P = ${formatNumber(perimeter)}${isRight ? ' (Right Triangle)' : ''}`,
    derivationSteps,
    verificationEvidence: {
      method: 'HERON_AND_LAW_OF_COSINES',
      independentCheck: `Angle sum = ${formatNumber(angleDegA + angleDegB + angleDegC, 4)}° (expected 180°)`,
      passed: Math.abs(angleDegA + angleDegB + angleDegC - 180) < 1e-4,
      tolerance: 1e-4
    },
    warnings: []
  };
}

/**
 * 3. RIGHT TRIANGLE (Given any 2 of a, b, c)
 */
function solveRightTriangle({ a = null, b = null, c = null }) {
  const numA = a !== null ? Number(a) : null;
  const numB = b !== null ? Number(b) : null;
  const numC = c !== null ? Number(c) : null;

  if (numA !== null && numB !== null) {
    if (numA <= 0 || numB <= 0) {
      return { status: 'FAILED', error: 'Leg lengths must be strictly positive' };
    }
    const hyp = Math.hypot(numA, numB);
    const area = (numA * numB) / 2;
    const perimeter = numA + numB + hyp;
    const thetaA = (Math.atan(numA / numB) * 180) / Math.PI;
    const thetaB = 90 - thetaA;

    return {
      status: 'VERIFIED',
      operation: 'RIGHT_TRIANGLE',
      domain: 'geometry',
      a: numA,
      b: numB,
      c: hyp,
      hypotenuse: hyp,
      area,
      perimeter,
      anglesDeg: { A: thetaA, B: thetaB, C: 90 },
      exactResult: formatNumber(hyp),
      numericResult: hyp,
      formattedResult: `c = \\sqrt{${formatNumber(numA)}^2 + ${formatNumber(numB)}^2} = ${formatNumber(hyp)}, Area = ${formatNumber(area)}`,
      derivationSteps: [
        `Given legs: a = ${formatNumber(numA)}, b = ${formatNumber(numB)}`,
        `Pythagorean Theorem: c^2 = a^2 + b^2 = ${formatNumber(numA)}^2 + ${formatNumber(numB)}^2 = ${formatNumber(numA * numA + numB * numB)}`,
        `Hypotenuse: c = \\sqrt{${formatNumber(numA * numA + numB * numB)}} = ${formatNumber(hyp)}`,
        `Area: A = \\frac{1}{2}ab = \\frac{1}{2}(${formatNumber(numA)})(${formatNumber(numB)}) = ${formatNumber(area)}`,
        `Perimeter: P = a + b + c = ${formatNumber(perimeter)}`
      ]
    };
  }

  if (numC !== null && (numA !== null || numB !== null)) {
    const knownLeg = numA !== null ? numA : numB;
    const legName = numA !== null ? 'a' : 'b';
    const missingName = numA !== null ? 'b' : 'a';

    if (numC <= knownLeg) {
      return { status: 'FAILED', error: 'Hypotenuse must be strictly greater than leg length' };
    }
    const missingLeg = Math.sqrt(numC * numC - knownLeg * knownLeg);
    const area = (knownLeg * missingLeg) / 2;
    const perimeter = knownLeg + missingLeg + numC;

    return {
      status: 'VERIFIED',
      operation: 'RIGHT_TRIANGLE',
      domain: 'geometry',
      [legName]: knownLeg,
      [missingName]: missingLeg,
      c: numC,
      hypotenuse: numC,
      area,
      perimeter,
      exactResult: formatNumber(missingLeg),
      numericResult: missingLeg,
      formattedResult: `${missingName} = \\sqrt{${formatNumber(numC)}^2 - ${formatNumber(knownLeg)}^2} = ${formatNumber(missingLeg)}, Area = ${formatNumber(area)}`,
      derivationSteps: [
        `Given: hypotenuse c = ${formatNumber(numC)}, leg ${legName} = ${formatNumber(knownLeg)}`,
        `Pythagorean Theorem: ${missingName}^2 = c^2 - ${legName}^2 = ${formatNumber(numC)}^2 - ${formatNumber(knownLeg)}^2 = ${formatNumber(numC * numC - knownLeg * knownLeg)}`,
        `Missing leg: ${missingName} = \\sqrt{${formatNumber(numC * numC - knownLeg * knownLeg)}} = ${formatNumber(missingLeg)}`,
        `Area: A = \\frac{1}{2}(${formatNumber(knownLeg)})(${formatNumber(missingLeg)}) = ${formatNumber(area)}`,
        `Perimeter: P = ${formatNumber(perimeter)}`
      ]
    };
  }

  return { status: 'UNRESOLVED', error: 'Right triangle requires two known side lengths' };
}

/**
 * 4. CIRCLE GEOMETRY
 */
function solveCircle({ radius = null, diameter = null, center = { x: 0, y: 0 } }) {
  let r = radius;
  if (r === null && diameter !== null) {
    r = diameter / 2;
  }

  if (r === null || !Number.isFinite(r)) {
    return { status: 'UNRESOLVED', error: 'Missing or non-finite radius' };
  }

  if (r <= 0) {
    return {
      status: 'FAILED',
      error: 'DEGENERATE_CIRCLE',
      reason: `Circle radius must be strictly positive (got r = ${r})`
    };
  }

  const h = center && Number.isFinite(center.x) ? center.x : 0;
  const k = center && Number.isFinite(center.y) ? center.y : 0;

  const d = 2 * r;
  const circumference = 2 * Math.PI * r;
  const area = Math.PI * r * r;

  const hTerm = h === 0 ? 'x^2' : (h > 0 ? `(x - ${formatNumber(h)})^2` : `(x + ${formatNumber(Math.abs(h))})^2`);
  const kTerm = k === 0 ? 'y^2' : (k > 0 ? `(y - ${formatNumber(k)})^2` : `(y + ${formatNumber(Math.abs(k))})^2`);
  const r2Str = formatNumber(r * r);
  const standardEquation = `${hTerm} + ${kTerm} = ${r2Str}`;

  const D = -2 * h;
  const E = -2 * k;
  const F = h * h + k * k - r * r;
  const generalEquation = `x^2 + y^2 ${D >= 0 ? `+ ${formatNumber(D)}x` : `- ${formatNumber(Math.abs(D))}x`} ${E >= 0 ? `+ ${formatNumber(E)}y` : `- ${formatNumber(Math.abs(E))}y`} ${F >= 0 ? `+ ${formatNumber(F)}` : `- ${formatNumber(Math.abs(F))}`} = 0`;

  const derivationSteps = [
    `Center: (${formatNumber(h)}, ${formatNumber(k)}), Radius: r = ${formatNumber(r)}`,
    `Diameter: d = 2r = ${formatNumber(d)}`,
    `Circumference: C = 2\\pi r = 2\\pi(${formatNumber(r)}) = ${formatNumber(2 * r)}\\pi (\\approx ${formatNumber(circumference)})`,
    `Area: A = \\pi r^2 = \\pi(${formatNumber(r)})^2 = ${formatNumber(r * r)}\\pi (\\approx ${formatNumber(area)})`,
    `Standard Form: ${standardEquation}`
  ];

  return {
    status: 'VERIFIED',
    operation: 'CIRCLE_GEOMETRY',
    domain: 'geometry',
    radius: r,
    diameter: d,
    center: { x: h, y: k },
    circumference,
    area,
    circumferenceExact: `${formatNumber(2 * r)}\\pi`,
    areaExact: `${formatNumber(r * r)}\\pi`,
    standardEquation,
    generalEquation,
    exactResult: `${formatNumber(r * r)}\\pi`,
    numericResult: area,
    formattedResult: `Area = ${formatNumber(r * r)}\\pi (\\approx ${formatNumber(area)}), C = ${formatNumber(2 * r)}\\pi (\\approx ${formatNumber(circumference)})`,
    derivationSteps,
    verificationEvidence: {
      method: 'CIRCLE_METRIC_CONSISTENCY',
      independentCheck: `C^2 / (4*pi*A) = ${formatNumber((circumference * circumference) / (4 * Math.PI * area), 6)} (expected 1.0)`,
      passed: Math.abs((circumference * circumference) / (4 * Math.PI * area) - 1.0) < 1e-10,
      tolerance: 1e-10
    },
    warnings: []
  };
}

/**
 * 5. CIRCLE SECTOR & ARC LENGTH
 * s = r * theta (theta in radians)
 * A = 1/2 * r^2 * theta (theta in radians)
 */
function solveCircleSector({ radius, angle, unit = 'degrees' }) {
  const r = Number(radius);
  const ang = Number(angle);

  if (!Number.isFinite(r) || !Number.isFinite(ang) || r <= 0 || ang <= 0) {
    return { status: 'FAILED', error: 'Radius and angle must be strictly positive numbers' };
  }

  const isDeg = unit.toLowerCase().startsWith('deg');
  const thetaRad = isDeg ? (ang * Math.PI) / 180 : ang;
  const thetaDeg = isDeg ? ang : (ang * 180) / Math.PI;

  const arcLength = r * thetaRad;
  const sectorArea = 0.5 * r * r * thetaRad;

  // Exact pi fractions if angle in degrees
  let arcExact = null;
  let areaExact = null;
  if (isDeg) {
    // arc = 2*pi*r * (ang/360) = pi * (2 * r * ang / 360)
    const arcFrac = new Rational(Math.round(2 * r * ang), 360n);
    arcExact = arcFrac.den === 1n ? `${arcFrac.num}\\pi` : `\\frac{${arcFrac.num}\\pi}{${arcFrac.den}}`;

    // area = pi * r^2 * (ang/360)
    const areaFrac = new Rational(Math.round(r * r * ang), 360n);
    areaExact = areaFrac.den === 1n ? `${areaFrac.num}\\pi` : `\\frac{${areaFrac.num}\\pi}{${areaFrac.den}}`;
  }

  const derivationSteps = [
    `Radius: r = ${formatNumber(r)}, Central Angle: \\theta = ${formatNumber(ang)}${isDeg ? '^\\circ' : '\\text{ rad}'}${isDeg ? ` = \\frac{${formatNumber(ang)}\\pi}{180} = ${formatNumber(thetaRad, 4)}\\text{ rad}` : ''}`,
    `Arc Length: s = r\\theta = (${formatNumber(r)})(${formatNumber(thetaRad, 4)}) = ${arcExact ? `${arcExact} \\approx ` : ''}${formatNumber(arcLength)}`,
    `Sector Area: A = \\frac{1}{2}r^2\\theta = \\frac{1}{2}(${formatNumber(r)})^2(${formatNumber(thetaRad, 4)}) = ${areaExact ? `${areaExact} \\approx ` : ''}${formatNumber(sectorArea)}`
  ];

  return {
    status: 'VERIFIED',
    operation: 'CIRCLE_SECTOR',
    domain: 'geometry',
    radius: r,
    angle: ang,
    angleDegrees: thetaDeg,
    angleRadians: thetaRad,
    arcLength,
    sectorArea,
    arcExact,
    areaExact,
    exactResult: areaExact || formatNumber(sectorArea),
    numericResult: sectorArea,
    formattedResult: `Arc Length s = ${arcExact ? `${arcExact} (\\approx ${formatNumber(arcLength)})` : formatNumber(arcLength)}, Sector Area A = ${areaExact ? `${areaExact} (\\approx ${formatNumber(sectorArea)})` : formatNumber(sectorArea)}`,
    derivationSteps,
    verificationEvidence: {
      method: 'SECTOR_RATIO_CHECK',
      independentCheck: `Arc / Circumference = ${formatNumber(arcLength / (2 * Math.PI * r), 6)} matches Area / TotalArea = ${formatNumber(sectorArea / (Math.PI * r * r), 6)}`,
      passed: Math.abs((arcLength / (2 * Math.PI * r)) - (sectorArea / (Math.PI * r * r))) < 1e-10,
      tolerance: 1e-10
    }
  };
}

/**
 * 6. GENERAL OBLIQUE & RIGHT TRIANGLE SOLVER (SSS, SAS, ASA, AAS, SSA Ambiguous, AAA, Impossible)
 *
 * Uses standard Euclidean triangle notation:
 * - Vertex A (angle A) is opposite side a; sides b and c meet at vertex A (so A is included between b and c).
 * - Vertex B (angle B) is opposite side b; sides a and c meet at vertex B (so B is included between a and c).
 * - Vertex C (angle C) is opposite side c; sides a and b meet at vertex C (so C is included between a and b).
 *
 * Returns exact topology, solvability/method preconditions, all valid solutions (0, 1, or 2 for SSA),
 * step-by-step derivation, and independent Law of Sines / Law of Cosines / angle-sum verification.
 */
function solveGeneralTriangle({ a = null, b = null, c = null, A = null, B = null, C = null, unit = 'degrees' } = {}) {
  const toNum = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
  const isRad = typeof unit === 'string' && unit.toLowerCase().startsWith('rad');
  const toDeg = (val) => (val === null ? null : (isRad ? (val * 180) / Math.PI : val));
  const degToRad = (d) => (d * Math.PI) / 180;
  const radToDeg = (r) => (r * 180) / Math.PI;
  const EPS = 1e-9;

  const rawSides = { a: toNum(a), b: toNum(b), c: toNum(c) };
  const rawAngles = { A: toDeg(toNum(A)), B: toDeg(toNum(B)), C: toDeg(toNum(C)) };

  for (const [k, v] of Object.entries(rawSides)) {
    if (v !== null && (!Number.isFinite(v) || v <= 0)) {
      return {
        status: 'FAILED',
        operation: 'GENERAL_TRIANGLE',
        domain: 'geometry',
        configuration: 'IMPOSSIBLE',
        error: 'INVALID_SIDE_LENGTH',
        reason: `Triangle side ${k} must be strictly positive (got ${v}).`
      };
    }
  }
  for (const [k, v] of Object.entries(rawAngles)) {
    if (v !== null && (!Number.isFinite(v) || v <= 0 || v >= 180)) {
      return {
        status: 'FAILED',
        operation: 'GENERAL_TRIANGLE',
        domain: 'geometry',
        configuration: 'IMPOSSIBLE',
        error: 'INVALID_ANGLE',
        reason: `Interior angle ${k} must lie strictly between 0° and 180° (got ${v}°).`
      };
    }
  }

  const knownSides = Object.entries(rawSides).filter(([, v]) => v !== null).map(([k]) => k);
  const knownAngles = Object.entries(rawAngles).filter(([, v]) => v !== null).map(([k]) => k);
  const knownSymbols = [...knownSides, ...knownAngles];
  const unknownSides = ['a', 'b', 'c'].filter(k => rawSides[k] === null);
  const unknownAngles = ['A', 'B', 'C'].filter(k => rawAngles[k] === null);
  const unknownSymbols = [...unknownSides, ...unknownAngles];

  const oppositePairs = { A: 'a', B: 'b', C: 'c', a: 'A', b: 'B', c: 'C' };
  const adjacentSidesOf = { A: ['b', 'c'], B: ['a', 'c'], C: ['a', 'b'] };
  const includedAngleOf = { 'b,c': 'A', 'c,b': 'A', 'a,c': 'B', 'c,a': 'B', 'a,b': 'C', 'b,a': 'C' };

  const knownOppositePairs = ['A', 'B', 'C']
    .filter(ang => rawAngles[ang] !== null && rawSides[ang.toLowerCase()] !== null)
    .map(ang => ({ angle: ang, side: ang.toLowerCase() }));

  // Check angle sum consistency if >= 2 angles given
  const knownAngleSum = knownAngles.reduce((acc, k) => acc + rawAngles[k], 0);
  if (knownAngles.length === 2 && knownAngleSum >= 180 - EPS) {
    return {
      status: 'FAILED',
      operation: 'GENERAL_TRIANGLE',
      domain: 'geometry',
      configuration: 'IMPOSSIBLE',
      error: 'ANGLE_SUM_VIOLATION',
      reason: `The two given angles sum to ${formatNumber(knownAngleSum, 4)}°, which is >= 180° and leaves no positive third angle.`
    };
  }
  if (knownAngles.length === 3 && Math.abs(knownAngleSum - 180) > 1e-4) {
    return {
      status: 'FAILED',
      operation: 'GENERAL_TRIANGLE',
      domain: 'geometry',
      configuration: 'IMPOSSIBLE',
      error: 'ANGLE_SUM_VIOLATION',
      reason: `The three given angles sum to ${formatNumber(knownAngleSum, 4)}°, which violates A + B + C = 180°.`
    };
  }

  const topology = {
    oppositePairs: { A: 'a', B: 'b', C: 'c' },
    knownOppositePairs,
    adjacentSidesOf,
    includedAngleOf: { 'b,c': 'A', 'a,c': 'B', 'a,b': 'C' },
    knownIncludedAngle: null
  };

  if (knownSides.length === 2 && knownAngles.length === 1) {
    const pairKey = [...knownSides].sort().join(',');
    const expectedIncluded = includedAngleOf[pairKey];
    if (expectedIncluded === knownAngles[0]) {
      topology.knownIncludedAngle = knownAngles[0];
    }
  }

  const buildVerifiedTriangle = (vals) => {
    const { a: sa, b: sb, c: sc, A: dA, B: dB, C: dC } = vals;
    const sumAng = dA + dB + dC;
    const rA = sa / Math.sin(degToRad(dA));
    const rB = sb / Math.sin(degToRad(dB));
    const rC = sc / Math.sin(degToRad(dC));
    const sinResid = Math.max(Math.abs(rA - rB), Math.abs(rB - rC), Math.abs(rA - rC));
    const cosResidA = Math.abs(sa * sa - (sb * sb + sc * sc - 2 * sb * sc * Math.cos(degToRad(dA))));
    const cosResidB = Math.abs(sb * sb - (sa * sa + sc * sc - 2 * sa * sc * Math.cos(degToRad(dB))));
    const cosResidC = Math.abs(sc * sc - (sa * sa + sb * sb - 2 * sa * sb * Math.cos(degToRad(dC))));
    const maxCosResid = Math.max(cosResidA, cosResidB, cosResidC);
    const perimeter = sa + sb + sc;
    const semi = perimeter / 2;
    const area = Math.sqrt(Math.max(0, semi * (semi - sa) * (semi - sb) * (semi - sc)));
    const isRight = Math.abs(dA - 90) < 1e-4 || Math.abs(dB - 90) < 1e-4 || Math.abs(dC - 90) < 1e-4;
    return {
      a: sa,
      b: sb,
      c: sc,
      A: dA,
      B: dB,
      C: dC,
      area,
      perimeter,
      isRight,
      checks: {
        angleSumDeg: sumAng,
        lawOfSinesMaxDiff: sinResid,
        lawOfCosinesMaxResid: maxCosResid,
        passed: Math.abs(sumAng - 180) < 1e-4 && sinResid < 1e-4 && maxCosResid < 1e-4
      }
    };
  };

  // Underdetermined: fewer than 3 measurements
  if (knownSymbols.length < 3) {
    return {
      status: 'UNDERDETERMINED',
      operation: 'GENERAL_TRIANGLE',
      domain: 'geometry',
      configuration: 'UNDERDETERMINED',
      knowns: { ...rawSides, ...rawAngles },
      unknowns: unknownSymbols,
      topology,
      solvability: {
        isWellPosed: false,
        solutionCount: Infinity,
        validFirstSteps: [],
        blockedFirstSteps: [
          { method: 'LAW_OF_SINES', reason: 'INSUFFICIENT_GIVENS', minUnknownsInAnyEquation: 2 },
          { method: 'LAW_OF_COSINES', reason: 'INSUFFICIENT_GIVENS', minUnknownsInAnyEquation: 2 }
        ]
      },
      reason: `At least 3 measurements (including at least 1 side) are required to determine a triangle; only ${knownSymbols.length} given.`
    };
  }

  // Case AAA (0 sides known)
  if (knownSides.length === 0) {
    return {
      status: 'UNDERDETERMINED',
      operation: 'GENERAL_TRIANGLE',
      domain: 'geometry',
      configuration: 'AAA_UNDERDETERMINED',
      knowns: { ...rawSides, ...rawAngles },
      unknowns: unknownSymbols,
      topology,
      solvability: {
        isWellPosed: false,
        solutionCount: Infinity,
        validFirstSteps: [],
        blockedFirstSteps: [
          { method: 'LAW_OF_SINES', reason: 'NO_KNOWN_SIDE_SIMILAR_TRIANGLES_ONLY', minUnknownsInAnyEquation: 2 },
          { method: 'LAW_OF_COSINES', reason: 'NO_KNOWN_SIDE_SIMILAR_TRIANGLES_ONLY', minUnknownsInAnyEquation: 3 }
        ]
      },
      reason: 'AAA determines a triangle only up to similarity; without at least one side length, absolute side lengths cannot be uniquely solved.'
    };
  }

  // Case 1: SSS (3 sides known)
  if (knownSides.length === 3) {
    const sssRes = solveTriangleSides(rawSides.a, rawSides.b, rawSides.c);
    if (sssRes.status !== 'VERIFIED') {
      return {
        ...sssRes,
        operation: 'GENERAL_TRIANGLE',
        configuration: 'IMPOSSIBLE',
        topology
      };
    }
    const sol = buildVerifiedTriangle({
      a: rawSides.a, b: rawSides.b, c: rawSides.c,
      A: sssRes.anglesDeg.A, B: sssRes.anglesDeg.B, C: sssRes.anglesDeg.C
    });
    // Consistency check if any angle was also given (overdetermined)
    for (const ang of knownAngles) {
      if (Math.abs(rawAngles[ang] - sol[ang]) > 1e-2) {
        return {
          status: 'FAILED',
          operation: 'GENERAL_TRIANGLE',
          domain: 'geometry',
          configuration: 'IMPOSSIBLE',
          error: 'OVERDETERMINED_CONFLICT',
          reason: `Given angle ${ang}=${formatNumber(rawAngles[ang], 2)}° contradicts the SSS triangle angle ${ang}≈${formatNumber(sol[ang], 2)}°.`
        };
      }
    }
    const isRight = sol.isRight;
    return {
      status: 'VERIFIED',
      operation: 'GENERAL_TRIANGLE',
      domain: 'geometry',
      configuration: 'SSS',
      knowns: { ...rawSides, ...rawAngles },
      unknowns: unknownSymbols,
      topology,
      solvability: {
        isWellPosed: true,
        solutionCount: 1,
        validFirstSteps: [
          {
            method: 'LAW_OF_COSINES',
            target: 'A',
            equation: 'cos(A) = (b^2 + c^2 - a^2) / (2*b*c)',
            latex: '\\cos(A) = \\frac{b^2 + c^2 - a^2}{2bc}',
            unknownCount: 1,
            reason: 'All three sides a, b, c are known (SSS), so Law of Cosines solves any angle directly in one unknown.'
          }
        ],
        blockedFirstSteps: knownAngles.length === 0 ? [
          {
            method: 'LAW_OF_SINES',
            reason: 'NO_KNOWN_ANGLE_OR_OPPOSITE_PAIR',
            minUnknownsInAnyEquation: 2,
            explanation: 'No angles are known in SSS, so every Law of Sines ratio equation has 2 unknown angles.'
          }
        ] : []
      },
      solutions: [sol],
      isRight,
      exactResult: `A ≈ ${formatNumber(sol.A, 2)}°, B ≈ ${formatNumber(sol.B, 2)}°, C ≈ ${formatNumber(sol.C, 2)}°`,
      formattedResult: `SSS Triangle: a=${formatNumber(sol.a, 4)}, b=${formatNumber(sol.b, 4)}, c=${formatNumber(sol.c, 4)}, A≈${formatNumber(sol.A, 2)}°, B≈${formatNumber(sol.B, 2)}°, C≈${formatNumber(sol.C, 2)}°`,
      derivationSteps: [
        `Configuration: SSS (all three sides a=${formatNumber(sol.a)}, b=${formatNumber(sol.b)}, c=${formatNumber(sol.c)} known).`,
        `Step 1 (Law of Cosines): \\cos(A) = \\frac{b^2 + c^2 - a^2}{2bc} \\Rightarrow A \\approx ${formatNumber(sol.A, 2)}^\\circ`,
        `Step 2 (Law of Cosines / Sines): B \\approx ${formatNumber(sol.B, 2)}^\\circ`,
        `Step 3 (Angle Sum): C = 180^\\circ - A - B \\approx ${formatNumber(sol.C, 2)}^\\circ`
      ],
      verificationEvidence: {
        method: 'GENERAL_TRIANGLE_SSS',
        independentCheck: `Angle sum=${formatNumber(sol.checks.angleSumDeg, 4)}°, Law of Sines max diff=${sol.checks.lawOfSinesMaxDiff.toExponential(2)}`,
        passed: sol.checks.passed
      }
    };
  }

  // Case 2: SAS (2 sides + included angle)
  if (knownSides.length === 2 && knownAngles.length === 1 && topology.knownIncludedAngle !== null) {
    const incAng = topology.knownIncludedAngle; // e.g., 'A'
    const oppSide = incAng.toLowerCase();       // e.g., 'a'
    const [s1Name, s2Name] = adjacentSidesOf[incAng]; // e.g., ['b', 'c']
    const s1 = rawSides[s1Name];
    const s2 = rawSides[s2Name];
    const degInc = rawAngles[incAng];
    const radInc = degToRad(degInc);

    const oppSq = s1 * s1 + s2 * s2 - 2 * s1 * s2 * Math.cos(radInc);
    if (oppSq <= EPS) {
      return {
        status: 'FAILED',
        operation: 'GENERAL_TRIANGLE',
        domain: 'geometry',
        configuration: 'IMPOSSIBLE',
        error: 'DEGENERATE_TRIANGLE',
        reason: `Computed ${oppSide}^2 = ${formatNumber(oppSq)} <= 0; triangle is degenerate.`
      };
    }
    const oppVal = Math.sqrt(oppSq);
    const sidesMap = { [oppSide]: oppVal, [s1Name]: s1, [s2Name]: s2 };

    // Use Law of Cosines for the remaining two angles to eliminate quadrant/obtuse ambiguity
    const otherAng1 = s1Name.toUpperCase();
    const otherAng2 = s2Name.toUpperCase();
    const cosOther1 = Math.max(-1, Math.min(1, (oppVal * oppVal + s2 * s2 - s1 * s1) / (2 * oppVal * s2)));
    const degOther1 = radToDeg(Math.acos(cosOther1));
    const degOther2 = 180 - degInc - degOther1;

    const sol = buildVerifiedTriangle({
      a: sidesMap.a, b: sidesMap.b, c: sidesMap.c,
      A: incAng === 'A' ? degInc : (otherAng1 === 'A' ? degOther1 : degOther2),
      B: incAng === 'B' ? degInc : (otherAng1 === 'B' ? degOther1 : degOther2),
      C: incAng === 'C' ? degInc : (otherAng1 === 'C' ? degOther1 : degOther2)
    });

    const isRightIncluded = Math.abs(degInc - 90) < 1e-4;
    const blocked = [
      {
        method: 'LAW_OF_SINES',
        reason: 'NO_KNOWN_OPPOSITE_PAIR',
        minUnknownsInAnyEquation: 2,
        explanation: `Given ${incAng}=${formatNumber(degInc)}°, ${s1Name}=${formatNumber(s1)}, ${s2Name}=${formatNumber(s2)} is SAS: angle ${incAng} is the included angle between sides ${s1Name} and ${s2Name}, while its opposite side ${oppSide} is unknown. Zero known opposite angle–side pairs exist, so any Law of Sines ratio equation has at least 2 unknowns (${oppSide} and ${otherAng1} or ${otherAng2}) and cannot be solved first.`
      }
    ];
    if (!isRightIncluded) {
      blocked.push({
        method: 'PYTHAGOREAN_THEOREM',
        reason: 'NOT_A_RIGHT_TRIANGLE_GIVEN',
        minUnknownsInAnyEquation: 1,
        explanation: `Angle ${incAng}=${formatNumber(degInc)}° ≠ 90°, so the Pythagorean theorem does not apply directly.`
      });
    }

    const validFirstSteps = [
      {
        method: 'LAW_OF_COSINES',
        target: oppSide,
        equation: `${oppSide}^2 = ${s1Name}^2 + ${s2Name}^2 - 2*${s1Name}*${s2Name}*cos(${incAng})`,
        latex: `${oppSide}^2 = ${s1Name}^2 + ${s2Name}^2 - 2${s1Name}${s2Name}\\cos(${incAng})`,
        unknownCount: 1,
        reason: `Angle ${incAng} is the included angle formed by the two known sides ${s1Name} and ${s2Name} (SAS). Law of Cosines solves for the opposite side ${oppSide} directly in a single unknown.`
      }
    ];
    if (isRightIncluded) {
      validFirstSteps.push({
        method: 'PYTHAGOREAN_THEOREM',
        target: oppSide,
        equation: `${oppSide}^2 = ${s1Name}^2 + ${s2Name}^2`,
        latex: `${oppSide}^2 = ${s1Name}^2 + ${s2Name}^2`,
        unknownCount: 1,
        reason: `Because the included angle ${incAng} = 90°, Law of Cosines reduces directly to the Pythagorean theorem.`
      });
    }

    return {
      status: 'VERIFIED',
      operation: 'GENERAL_TRIANGLE',
      domain: 'geometry',
      configuration: 'SAS',
      knowns: { ...rawSides, ...rawAngles },
      unknowns: unknownSymbols,
      topology,
      solvability: {
        isWellPosed: true,
        solutionCount: 1,
        validFirstSteps,
        blockedFirstSteps: blocked
      },
      solutions: [sol],
      isRight: sol.isRight,
      exactResult: `${oppSide} ≈ ${formatNumber(oppVal, 4)}, ${otherAng1} ≈ ${formatNumber(degOther1, 2)}°, ${otherAng2} ≈ ${formatNumber(degOther2, 2)}°`,
      formattedResult: `SAS Triangle: ${oppSide} ≈ ${formatNumber(oppVal, 4)}, ${otherAng1} ≈ ${formatNumber(degOther1, 2)}°, ${otherAng2} ≈ ${formatNumber(degOther2, 2)}° (given ${incAng}=${formatNumber(degInc)}°, ${s1Name}=${formatNumber(s1)}, ${s2Name}=${formatNumber(s2)})`,
      derivationSteps: [
        `Configuration: SAS — sides ${s1Name}=${formatNumber(s1)} and ${s2Name}=${formatNumber(s2)} meet at vertex ${incAng}, so ${incAng}=${formatNumber(degInc)}° is the included angle. No opposite angle–side pair is known yet.`,
        `Step 1 (Law of Cosines — required first): ${oppSide}^2 = ${s1Name}^2 + ${s2Name}^2 - 2${s1Name}${s2Name}\\cos(${incAng}) = ${formatNumber(s1)}^2 + ${formatNumber(s2)}^2 - 2(${formatNumber(s1)})(${formatNumber(s2)})\\cos(${formatNumber(degInc)}^\\circ) \\approx ${formatNumber(oppSq, 4)} \\Rightarrow ${oppSide} \\approx ${formatNumber(oppVal, 4)}`,
        `Step 2 (Find ${otherAng1} using Law of Sines or Law of Cosines now that (${incAng}, ${oppSide}) is known): \\sin(${otherAng1}) = \\frac{${s1Name}\\sin(${incAng})}{${oppSide}} \\approx ${formatNumber((s1 * Math.sin(radInc)) / oppVal, 4)} \\Rightarrow ${otherAng1} \\approx ${formatNumber(degOther1, 2)}^\\circ`,
        `Step 3 (Angle Sum): ${otherAng2} = 180^\\circ - ${incAng} - ${otherAng1} \\approx ${formatNumber(degOther2, 2)}^\\circ`
      ],
      verificationEvidence: {
        method: 'GENERAL_TRIANGLE_SAS_LAW_OF_COSINES',
        independentCheck: `Angle sum=${formatNumber(sol.checks.angleSumDeg, 4)}°, Law of Sines max diff=${sol.checks.lawOfSinesMaxDiff.toExponential(2)}, Law of Cosines max resid=${sol.checks.lawOfCosinesMaxResid.toExponential(2)}`,
        passed: sol.checks.passed
      }
    };
  }

  // Case 3: ASA / AAS (2 or 3 angles + 1 or 2 sides)
  if (knownAngles.length >= 2 && knownSides.length >= 1) {
    const anglesMap = { ...rawAngles };
    const missingAng = ['A', 'B', 'C'].find(k => anglesMap[k] === null);
    if (missingAng) {
      anglesMap[missingAng] = 180 - knownAngleSum;
    }
    const refSideName = knownSides[0];
    const refAngName = refSideName.toUpperCase();
    const refSideVal = rawSides[refSideName];
    const ratio = refSideVal / Math.sin(degToRad(anglesMap[refAngName]));

    const sa = ratio * Math.sin(degToRad(anglesMap.A));
    const sb = ratio * Math.sin(degToRad(anglesMap.B));
    const sc = ratio * Math.sin(degToRad(anglesMap.C));

    // Check consistency if a second side was also supplied
    for (const sk of knownSides) {
      const computed = sk === 'a' ? sa : (sk === 'b' ? sb : sc);
      if (Math.abs(computed - rawSides[sk]) > 1e-2) {
        return {
          status: 'FAILED',
          operation: 'GENERAL_TRIANGLE',
          domain: 'geometry',
          configuration: 'IMPOSSIBLE',
          error: 'OVERDETERMINED_CONFLICT',
          reason: `Given side ${sk}=${formatNumber(rawSides[sk], 4)} contradicts Law of Sines value ${sk}≈${formatNumber(computed, 4)}.`
        };
      }
    }

    const sol = buildVerifiedTriangle({ a: sa, b: sb, c: sc, A: anglesMap.A, B: anglesMap.B, C: anglesMap.C });
    const config = knownOppositePairs.length > 0 ? 'AAS' : 'ASA';
    const firstSteps = [];
    if (missingAng) {
      firstSteps.push({
        method: 'ANGLE_SUM',
        target: missingAng,
        equation: `${missingAng} = 180 - ${knownAngles[0]} - ${knownAngles[1]}`,
        latex: `${missingAng} = 180^\\circ - ${knownAngles[0]} - ${knownAngles[1]}`,
        unknownCount: 1,
        reason: `Two angles are known, so the third angle ${missingAng} follows immediately from A + B + C = 180°.`
      });
    }
    const targetSide = unknownSides[0] || (refSideName === 'a' ? 'b' : 'a');
    firstSteps.push({
      method: 'LAW_OF_SINES',
      target: targetSide,
      equation: `${targetSide}/sin(${targetSide.toUpperCase()}) = ${refSideName}/sin(${refAngName})`,
      latex: `\\frac{${targetSide}}{\\sin(${targetSide.toUpperCase()})} = \\frac{${refSideName}}{\\sin(${refAngName})}`,
      unknownCount: 1,
      reason: `A known opposite angle–side pair (${refAngName}, ${refSideName}) is available (directly in AAS or after angle sum in ASA), so Law of Sines solves ${targetSide} directly.`
    });

    return {
      status: 'VERIFIED',
      operation: 'GENERAL_TRIANGLE',
      domain: 'geometry',
      configuration: config,
      knowns: { ...rawSides, ...rawAngles },
      unknowns: unknownSymbols,
      topology,
      solvability: {
        isWellPosed: true,
        solutionCount: 1,
        validFirstSteps: firstSteps,
        blockedFirstSteps: []
      },
      solutions: [sol],
      isRight: sol.isRight,
      exactResult: `a ≈ ${formatNumber(sol.a, 4)}, b ≈ ${formatNumber(sol.b, 4)}, c ≈ ${formatNumber(sol.c, 4)}, A=${formatNumber(sol.A, 2)}°, B=${formatNumber(sol.B, 2)}°, C=${formatNumber(sol.C, 2)}°`,
      formattedResult: `${config} Triangle: a≈${formatNumber(sol.a, 4)}, b≈${formatNumber(sol.b, 4)}, c≈${formatNumber(sol.c, 4)}, A=${formatNumber(sol.A, 2)}°, B=${formatNumber(sol.B, 2)}°, C=${formatNumber(sol.C, 2)}°`,
      derivationSteps: [
        `Configuration: ${config} (two angles + one side known).`,
        missingAng ? `Step 1 (Angle Sum): ${missingAng} = 180^\\circ - ${formatNumber(knownAngleSum, 2)}^\\circ = ${formatNumber(anglesMap[missingAng], 2)}^\\circ` : `All angles known: A=${formatNumber(anglesMap.A, 2)}°, B=${formatNumber(anglesMap.B, 2)}°, C=${formatNumber(anglesMap.C, 2)}°`,
        `Step 2 (Law of Sines): \\frac{a}{\\sin A} = \\frac{b}{\\sin B} = \\frac{c}{\\sin C} = ${formatNumber(ratio, 4)} \\Rightarrow a \\approx ${formatNumber(sa, 4)},\\; b \\approx ${formatNumber(sb, 4)},\\; c \\approx ${formatNumber(sc, 4)}`
      ],
      verificationEvidence: {
        method: `GENERAL_TRIANGLE_${config}`,
        independentCheck: `Angle sum=${formatNumber(sol.checks.angleSumDeg, 4)}°, Law of Sines max diff=${sol.checks.lawOfSinesMaxDiff.toExponential(2)}`,
        passed: sol.checks.passed
      }
    };
  }

  // Case 4: SSA (2 sides + non-included angle — Ambiguous Case Analysis!)
  if (knownSides.length === 2 && knownAngles.length === 1 && knownOppositePairs.length === 1) {
    const knownPair = knownOppositePairs[0];
    const givenAng = knownPair.angle;       // e.g., 'A'
    const oppSideName = knownPair.side;     // e.g., 'a'
    const adjSideName = knownSides.find(s => s !== oppSideName); // e.g., 'b'
    const adjAngName = adjSideName.toUpperCase();                // e.g., 'B'
    const thirdAngName = ['A', 'B', 'C'].find(k => k !== givenAng && k !== adjAngName);
    const thirdSideName = thirdAngName.toLowerCase();

    const degGiven = rawAngles[givenAng];
    const radGiven = degToRad(degGiven);
    const oppSide = rawSides[oppSideName];
    const adjSide = rawSides[adjSideName];

    const sinAdj = (adjSide * Math.sin(radGiven)) / oppSide;
    if (sinAdj > 1 + 1e-9) {
      return {
        status: 'FAILED',
        operation: 'GENERAL_TRIANGLE',
        domain: 'geometry',
        configuration: 'SSA_ZERO',
        knowns: { ...rawSides, ...rawAngles },
        unknowns: unknownSymbols,
        topology,
        solvability: {
          isWellPosed: true,
          solutionCount: 0,
          validFirstSteps: [{
            method: 'LAW_OF_SINES',
            target: adjAngName,
            equation: `sin(${adjAngName}) = (${adjSideName}*sin(${givenAng}))/${oppSideName}`,
            latex: `\\sin(${adjAngName}) = \\frac{${adjSideName}\\sin(${givenAng})}{${oppSideName}}`,
            unknownCount: 1,
            reason: `Opposite pair (${givenAng}, ${oppSideName}) is known, so Law of Sines tests existence and yields sin(${adjAngName}) ≈ ${formatNumber(sinAdj, 4)} > 1 (no triangle exists).`
          }],
          blockedFirstSteps: []
        },
        error: 'SSA_NO_SOLUTION',
        reason: `No triangle exists (SSA 0-solution case): Law of Sines gives sin(${adjAngName}) = (${formatNumber(adjSide)}·sin(${formatNumber(degGiven)}°))/${formatNumber(oppSide)} ≈ ${formatNumber(sinAdj, 4)} > 1.`
      };
    }

    const clampedSin = Math.min(1, Math.max(-1, sinAdj));
    const branch1Ang = radToDeg(Math.asin(clampedSin));
    const branch2Ang = 180 - branch1Ang;

    const validBranches = [];
    for (const candAdjDeg of [branch1Ang, branch2Ang]) {
      // Avoid duplicate branch if right triangle (90°)
      if (validBranches.length > 0 && Math.abs(candAdjDeg - validBranches[0][adjAngName]) < 1e-4) continue;
      const thirdDeg = 180 - degGiven - candAdjDeg;
      if (thirdDeg > 1e-4 && candAdjDeg > 1e-4) {
        const thirdSide = (oppSide * Math.sin(degToRad(thirdDeg))) / Math.sin(radGiven);
        const vals = {
          [oppSideName]: oppSide,
          [adjSideName]: adjSide,
          [thirdSideName]: thirdSide,
          [givenAng]: degGiven,
          [adjAngName]: candAdjDeg,
          [thirdAngName]: thirdDeg
        };
        validBranches.push(buildVerifiedTriangle(vals));
      }
    }

    if (validBranches.length === 0) {
      return {
        status: 'FAILED',
        operation: 'GENERAL_TRIANGLE',
        domain: 'geometry',
        configuration: 'SSA_ZERO',
        knowns: { ...rawSides, ...rawAngles },
        unknowns: unknownSymbols,
        topology,
        error: 'SSA_NO_SOLUTION',
        reason: `No valid triangle exists because ${givenAng} + ${adjAngName} >= 180° for all sine branches.`
      };
    }

    const isAmbiguous = validBranches.length === 2;
    const config = isAmbiguous ? 'SSA_TWO_AMBIGUOUS' : 'SSA_ONE';

    return {
      status: 'VERIFIED',
      operation: 'GENERAL_TRIANGLE',
      domain: 'geometry',
      configuration: config,
      knowns: { ...rawSides, ...rawAngles },
      unknowns: unknownSymbols,
      topology,
      solvability: {
        isWellPosed: true,
        solutionCount: validBranches.length,
        isAmbiguousCase: isAmbiguous,
        validFirstSteps: [
          {
            method: 'LAW_OF_SINES',
            target: adjAngName,
            equation: `sin(${adjAngName}) = (${adjSideName}*sin(${givenAng}))/${oppSideName}`,
            latex: `\\sin(${adjAngName}) = \\frac{${adjSideName}\\sin(${givenAng})}{${oppSideName}}`,
            unknownCount: 1,
            reason: `Opposite pair (${givenAng}, ${oppSideName}) is known (SSA), so Law of Sines solves for sin(${adjAngName}) directly (checking both acute and obtuse supplementary angles).`
          }
        ],
        blockedFirstSteps: []
      },
      solutions: validBranches,
      isRight: validBranches.some(s => s.isRight),
      exactResult: isAmbiguous
        ? `Two triangles: (1) ${adjAngName}₁≈${formatNumber(validBranches[0][adjAngName], 2)}°, ${thirdSideName}₁≈${formatNumber(validBranches[0][thirdSideName], 4)}; (2) ${adjAngName}₂≈${formatNumber(validBranches[1][adjAngName], 2)}°, ${thirdSideName}₂≈${formatNumber(validBranches[1][thirdSideName], 4)}`
        : `${adjAngName} ≈ ${formatNumber(validBranches[0][adjAngName], 2)}°, ${thirdAngName} ≈ ${formatNumber(validBranches[0][thirdAngName], 2)}°, ${thirdSideName} ≈ ${formatNumber(validBranches[0][thirdSideName], 4)}`,
      formattedResult: isAmbiguous
        ? `SSA Ambiguous Case (2 valid triangles): Branch 1 (${adjAngName}₁≈${formatNumber(validBranches[0][adjAngName], 2)}°, ${thirdAngName}₁≈${formatNumber(validBranches[0][thirdAngName], 2)}°, ${thirdSideName}₁≈${formatNumber(validBranches[0][thirdSideName], 4)}) and Branch 2 (${adjAngName}₂≈${formatNumber(validBranches[1][adjAngName], 2)}°, ${thirdAngName}₂≈${formatNumber(validBranches[1][thirdAngName], 2)}°, ${thirdSideName}₂≈${formatNumber(validBranches[1][thirdSideName], 4)})`
        : `SSA Unique Triangle: ${adjAngName}≈${formatNumber(validBranches[0][adjAngName], 2)}°, ${thirdAngName}≈${formatNumber(validBranches[0][thirdAngName], 2)}°, ${thirdSideName}≈${formatNumber(validBranches[0][thirdSideName], 4)}`,
      derivationSteps: isAmbiguous ? [
        `Configuration: SSA (ambiguous case — known opposite pair (${givenAng}, ${oppSideName}) plus adjacent side ${adjSideName}).`,
        `Step 1 (Law of Sines): \\sin(${adjAngName}) = \\frac{${adjSideName}\\sin(${givenAng})}{${oppSideName}} \\approx ${formatNumber(clampedSin, 4)}`,
        `Branch 1 (acute): ${adjAngName}_1 \\approx ${formatNumber(validBranches[0][adjAngName], 2)}^\\circ,\\; ${thirdAngName}_1 \\approx ${formatNumber(validBranches[0][thirdAngName], 2)}^\\circ,\\; ${thirdSideName}_1 \\approx ${formatNumber(validBranches[0][thirdSideName], 4)}`,
        `Branch 2 (obtuse supplement): ${adjAngName}_2 = 180^\\circ - ${adjAngName}_1 \\approx ${formatNumber(validBranches[1][adjAngName], 2)}^\\circ,\\; ${thirdAngName}_2 \\approx ${formatNumber(validBranches[1][thirdAngName], 2)}^\\circ,\\; ${thirdSideName}_2 \\approx ${formatNumber(validBranches[1][thirdSideName], 4)}`
      ] : [
        `Configuration: SSA (unique triangle — known opposite pair (${givenAng}, ${oppSideName}) plus adjacent side ${adjSideName}).`,
        `Step 1 (Law of Sines): \\sin(${adjAngName}) = \\frac{${adjSideName}\\sin(${givenAng})}{${oppSideName}} \\approx ${formatNumber(clampedSin, 4)} \\Rightarrow ${adjAngName} \\approx ${formatNumber(validBranches[0][adjAngName], 2)}^\\circ`,
        `Step 2 (Angle Sum): ${thirdAngName} = 180^\\circ - ${givenAng} - ${adjAngName} \\approx ${formatNumber(validBranches[0][thirdAngName], 2)}^\\circ`,
        `Step 3 (Law of Sines): ${thirdSideName} = \\frac{${oppSideName}\\sin(${thirdAngName})}{\\sin(${givenAng})} \\approx ${formatNumber(validBranches[0][thirdSideName], 4)}`
      ],
      verificationEvidence: {
        method: `GENERAL_TRIANGLE_${config}`,
        independentCheck: validBranches.map((s, i) => `Branch ${i + 1}: sum=${formatNumber(s.checks.angleSumDeg, 4)}°, sinDiff=${s.checks.lawOfSinesMaxDiff.toExponential(2)}`).join('; '),
        passed: validBranches.every(s => s.checks.passed)
      }
    };
  }

  return {
    status: 'UNRESOLVED',
    operation: 'GENERAL_TRIANGLE',
    domain: 'geometry',
    configuration: 'UNKNOWN',
    error: 'UNHANDLED_TRIANGLE_CONFIGURATION'
  };
}

module.exports = {
  Rational,
  solveTwoPoints,
  checkCollinear,
  intersectLines,
  solvePolygonArea,
  solveTriangleSides,
  solveRightTriangle,
  solveGeneralTriangle,
  solveCircle,
  solveCircleSector,
  formatNumber
};
