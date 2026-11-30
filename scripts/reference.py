#!/usr/bin/env python3
"""Writes tests/reference.json: formulas with values computed here, independently of the engine.

Only the Python standard library is used: math, statistics, datetime, decimal, fractions, re, and
numerical integration or exact rational sums for distributions that have no library routine.
"""
import datetime as dt, json, math, os, statistics as st
from decimal import Decimal, ROUND_HALF_UP, ROUND_UP, ROUND_DOWN
from fractions import Fraction

C = []
def case(f, v, data=None, tol=1e-9): C.append({"f": f, "v": v, "data": data, "tol": tol})
def E(code): return {"e": code}
def q(x, places, how=ROUND_HALF_UP): return float(Decimal(str(x)).quantize(Decimal(1).scaleb(-places), rounding=how))
def serial(y, m, d): return (dt.date(y, m, d) - dt.date(1899, 12, 30)).days
def date(n): return dt.date(1899, 12, 30) + dt.timedelta(days=n)
def simpson(f, a, b, n=20000):
    h = (b - a) / n
    return h / 3 * (f(a) + f(b) + 4 * math.fsum(f(a + (2*i+1)*h) for i in range(n//2)) + 2 * math.fsum(f(a + 2*i*h) for i in range(1, n//2)))
def bisect(f, p, lo, hi):
    for _ in range(200):
        m = (lo + hi) / 2
        if f(m) < p: lo = m
        else: hi = m
    return (lo + hi) / 2
N = st.NormalDist()

# ---- math
for x in (0.3, -0.7):
    for n, f in (("ACOS", math.acos), ("ASIN", math.asin), ("ATANH", math.atanh), ("ASINH", math.asinh), ("ATAN", math.atan), ("COS", math.cos), ("COSH", math.cosh), ("SIN", math.sin), ("SINH", math.sinh), ("TAN", math.tan), ("TANH", math.tanh), ("ABS", abs), ("EXP", math.exp), ("INT", math.floor), ("DEGREES", math.degrees), ("RADIANS", math.radians), ("ERFC", math.erfc)):
        case(f"={n}({x})", f(x), tol=1e-12)
    for n, f in (("SEC", math.cos), ("CSC", math.sin), ("COT", math.tan), ("SECH", math.cosh), ("CSCH", math.sinh), ("COTH", math.tanh)):
        case(f"={n}({x})", 1 / f(x), tol=1e-12)
    case(f"=ACOT({x})", math.atan2(1, x)); case(f"=ERF({x})", math.erf(x), tol=1e-13)
case("=ERF(0.2,1.1)", math.erf(1.1) - math.erf(0.2)); case("=ACOSH(2.5)", math.acosh(2.5)); case("=ACOS(2)", E("#NUM!"))
case("=ATAN2(-1,2)", math.atan2(2, -1)); case("=ATAN2(0,0)", E("#DIV/0!"))
case("=LN(7)", math.log(7)); case("=LN(0)", E("#NUM!")); case("=LOG10(1000)", 3); case("=LOG(8,2)", 3); case("=LOG(50)", math.log10(50)); case("=LOG(5,1)", E("#DIV/0!"))
case("=SQRT(2)", math.sqrt(2)); case("=SQRT(-1)", E("#NUM!")); case("=SQRTPI(2)", math.sqrt(2*math.pi)); case("=SIGN(-4)", -1); case("=POWER(2,0.5)", 2**0.5); case("=POWER(0,0)", E("#NUM!")); case("=PI()", math.pi)
case("=MOD(-7,3)", -7 % 3); case("=MOD(7,-3)", 7 % -3); case("=MOD(1,0)", E("#DIV/0!")); case("=QUOTIENT(-7,2)", -3)
for x, p in ((1.005, 2), (2.675, 2), (-1.5, 0), (2.5, 0), (1234.5678, -2), (0.285, 2), (1e-7, 3)):
    case(f"=ROUND({x},{p})", q(x, p), tol=0); case(f"=ROUNDUP({x},{p})", q(x, p, ROUND_UP), tol=0); case(f"=ROUNDDOWN({x},{p})", q(x, p, ROUND_DOWN), tol=0); case(f"=TRUNC({x},{p})", q(x, p, ROUND_DOWN), tol=0)
case("=CEILING(2.5,1)", 3); case("=CEILING(-2.5,-2)", -4); case("=CEILING(-2.5,2)", -2); case("=CEILING(2.5,-2)", E("#NUM!")); case("=CEILING(0.234,0.01)", 0.24)
case("=FLOOR(3.7,2)", 2); case("=FLOOR(-2.5,-2)", -2); case("=FLOOR(-2.5,2)", -4); case("=FLOOR(1.58,0.1)", 1.5); case("=FLOOR(1,0)", E("#DIV/0!"))
case("=CEILING.MATH(24.3,5)", 25); case("=CEILING.MATH(-8.1,2)", -8); case("=CEILING.MATH(-5.5,2,-1)", -6); case("=FLOOR.MATH(24.3,5)", 20); case("=FLOOR.MATH(-8.1,2)", -10); case("=FLOOR.MATH(-5.5,2,-1)", -4)
case("=CEILING.PRECISE(-4.1,2)", -4); case("=FLOOR.PRECISE(-4.1,2)", -6); case("=ISO.CEILING(4.3)", 5)
case("=MROUND(10,3)", 9); case("=MROUND(-10,-3)", -9); case("=MROUND(5,-2)", E("#NUM!")); case("=EVEN(1.5)", 2); case("=EVEN(-1)", -2); case("=ODD(1.5)", 3); case("=ODD(-2)", -3); case("=ODD(0)", 1)
case("=FACT(10)", math.factorial(10)); case("=FACT(-1)", E("#NUM!")); case("=FACTDOUBLE(7)", 105); case("=FACTDOUBLE(6)", 48)
for n, k in ((8, 2), (30, 15), (50, 25)): case(f"=COMBIN({n},{k})", math.comb(n, k), tol=1e-12)
case("=COMBINA(4,3)", math.comb(6, 3)); case("=PERMUT(10,4)", math.perm(10, 4)); case("=PERMUTATIONA(3,2)", 9); case("=MULTINOMIAL(2,3,4)", math.factorial(9) / (2*6*24))
case("=GCD(84,36,60)", math.gcd(84, 36, 60)); case("=LCM(4,6,10)", math.lcm(4, 6, 10))
for x in (0.5, 4.5, 7, -1.5, 30.25): case(f"=GAMMA({x})", math.gamma(x), tol=1e-11)
for x in (0.1, 2.5, 100): case(f"=GAMMALN({x})", math.lgamma(x), tol=1e-12); case(f"=GAMMALN.PRECISE({x})", math.lgamma(x), tol=1e-12)
case("=GAMMA(0)", E("#NUM!")); case("=BETA(2.5,3)", math.gamma(2.5)*math.gamma(3)/math.gamma(5.5))
case("=DELTA(5,5)", 1); case("=DELTA(5)", 0); case("=GESTEP(5,4)", 1); case("=GESTEP(-1)", 0)
D = [[3, 10], [5, 20], [8, 15], [2, 40], [None, 5], ["x", 6]]
case("=SUM(A1:B6)", 3+5+8+2+10+20+15+40+5+6, D); case('=SUM("3",TRUE,4)', 8); case('=SUM("x")', E("#VALUE!")); case("=SUM(A6)", 0, D); case("=PRODUCT(A1:A5)", 240, D); case("=SUMSQ(A1:A4)", 9+25+64+4, D)
case("=SUMPRODUCT(A1:A6,B1:B6)", 30+100+120+80, D); case("=SUMPRODUCT((A1:A4>2)*B1:B4)", 45, D); case("=SUMX2MY2(A1:A4,B1:B4)", sum(a*a-b*b for a, b in ((3, 10), (5, 20), (8, 15), (2, 40))), D); case("=SUMX2PY2(A1:A4,B1:B4)", sum(a*a+b*b for a, b in ((3, 10), (5, 20), (8, 15), (2, 40))), D); case("=SUMXMY2(A1:A4,B1:B4)", sum((a-b)**2 for a, b in ((3, 10), (5, 20), (8, 15), (2, 40))), D)
case("=SERIESSUM(0.5,0,2,{1,-0.5,0.0416666666666667})", 1 - 0.5*0.25 + 0.0416666666666667*0.0625)
case('=SUMIF(A1:A6,">=3",B1:B6)', 45, D); case('=SUMIF(A1:A6,"x",B1:B6)', 6, D); case('=SUMIF(A1:A6,">3")', 13, D); case('=SUMIFS(B1:B6,A1:A6,">2",B1:B6,"<20")', 25, D)
case("=SUBTOTAL(9,A1:A4)", 18, D); case("=SUBTOTAL(1,A1:A4)", 4.5, D); case("=SUBTOTAL(103,A1:A6)", 5, D); case("=AGGREGATE(12,0,A1:A4)", 4, D); case("=AGGREGATE(4,6,A1:A4)", 8, D)
case("=ROMAN(1994)", "MCMXCIV"); case('=ARABIC("MCMXCIV")', 1994); case('=ARABIC("-XIV")', -14); case("=BASE(255,16,4)", "00FF"); case('=DECIMAL("zz",36)', int("zz", 36)); case('=DECIMAL("9",8)', E("#NUM!"))
case("=BITAND(13,25)", 13 & 25); case("=BITOR(13,25)", 13 | 25); case("=BITXOR(13,25)", 13 ^ 25); case("=BITLSHIFT(5,40)", 5 << 40); case("=BITRSHIFT(1000,3)", 125)
case("=DEC2BIN(-100)", "1110011100"); case("=DEC2BIN(9,6)", "001001"); case("=DEC2HEX(-54)", "FFFFFFFFCA"); case("=DEC2OCT(58)", "72"); case('=BIN2DEC("1111111111")', -1); case('=BIN2HEX("11111011",4)', "00FB"); case('=BIN2OCT("1001")', "11"); case('=HEX2DEC("FFFFFFFF5B")', -165); case('=HEX2BIN("F",8)', "00001111"); case('=HEX2OCT("F")', "17"); case('=OCT2DEC("7777777533")', -165); case('=OCT2BIN("3")', "11"); case('=OCT2HEX("100")', "40"); case("=DEC2BIN(512)", E("#NUM!"))
case("=MUNIT(2)", [[1, 0], [0, 1]]); case("=MDETERM({1,2,3;0,1,4;5,6,0})", 1); case("=MINVERSE({4,7;2,6})", [[0.6, -0.7], [-0.2, 0.4]]); case("=MINVERSE({1,2;2,4})", E("#NUM!")); case("=MMULT({1,2;3,4},{5,6;7,8})", [[19, 22], [43, 50]])
M = [[Fraction(1, i+j+1) for j in range(4)] for i in range(4)]
def finv(m):
    n = len(m); a = [r[:] + [Fraction(int(i == j)) for j in range(n)] for i, r in enumerate(m)]
    for k in range(n):
        p = next(i for i in range(k, n) if a[i][k]); a[k], a[p] = a[p], a[k]; a[k] = [x / a[k][k] for x in a[k]]
        for i in range(n):
            if i != k: a[i] = [x - a[i][k] * y for x, y in zip(a[i], a[k])]
    return [[float(x) for x in r[n:]] for r in a]
case("=MINVERSE(MAKEARRAY(4,4,LAMBDA(i,j,1/(i+j-1))))", finv(M), tol=1e-9)

# ---- statistics
V = [4, 8, 15, 16, 23, 42, 8]; W = [2.1, 3.9, 8.2, 7.8, 12.1, 20.5, 4.4]; DV = [[a, b] for a, b in zip(V, W)]
A, B = "A1:A7", "B1:B7"
n = len(V); mu = st.mean(V)
for name, v in (("AVERAGE", mu), ("MEDIAN", 15), ("MODE", 8), ("MODE.SNGL", 8), ("STDEV", st.stdev(V)), ("STDEV.S", st.stdev(V)), ("STDEVP", st.pstdev(V)), ("STDEV.P", st.pstdev(V)), ("VAR", st.variance(V)), ("VAR.S", st.variance(V)), ("VARP", st.pvariance(V)), ("VAR.P", st.pvariance(V)), ("GEOMEAN", st.geometric_mean(V)), ("HARMEAN", st.harmonic_mean(V)), ("MAX", 42), ("MIN", 4), ("COUNT", 7), ("COUNTA", 7), ("DEVSQ", sum((x-mu)**2 for x in V)), ("AVEDEV", sum(abs(x-mu) for x in V)/n), ("AVERAGEA", mu), ("MAXA", 42), ("MINA", 4), ("STDEVA", st.stdev(V)), ("VARA", st.variance(V))):
    case(f"={name}({A})", v, DV)
sd, psd = st.stdev(V), st.pstdev(V)
case(f"=SKEW({A})", n/((n-1)*(n-2))*sum(((x-mu)/sd)**3 for x in V), DV); case(f"=SKEW.P({A})", sum(((x-mu)/psd)**3 for x in V)/n, DV)
case(f"=KURT({A})", n*(n+1)/((n-1)*(n-2)*(n-3))*sum(((x-mu)/sd)**4 for x in V) - 3*(n-1)**2/((n-2)*(n-3)), DV)
case("=AVERAGEA(A1:A6)", 18/5, D); case("=MAXA(A1:A6)", 8, D); case("=MINA(A1:A6)", 0, D); case("=COUNT(A1:A6)", 4, D); case("=COUNTA(A1:A6)", 5, D); case("=COUNTBLANK(A1:A6)", 1, D); case('=COUNT("3",TRUE,"x")', 2)
case('=COUNTIF(A1:A7,">8")', 4, DV); case('=COUNTIF(A1:A7,8)', 2, DV); case('=COUNTIFS(A1:A7,">4",B1:B7,"<9")', 4, DV); case('=AVERAGEIF(A1:A7,">8")', 24, DV); case('=AVERAGEIFS(B1:B7,A1:A7,8)', (3.9+4.4)/2, DV); case('=MAXIFS(A1:A7,B1:B7,"<10")', 16, DV); case('=MINIFS(A1:A7,B1:B7,">5")', 15, DV)
case('=COUNTIF(A1:A7,{8;42;1})', [[2], [1], [0]], DV); case('=SUMIFS(B1:B7,A1:A7,{4,8})', [[2.1, 8.3]], DV); case(f"=LARGE({A},2)", 23, DV); case(f"=SMALL({A},2)", 8, DV); case(f"=LARGE({A},9)", E("#NUM!"), DV)
qi = st.quantiles(V, n=4, method="inclusive"); qe = st.quantiles(V, n=4, method="exclusive")
case(f"=QUARTILE({A},1)", qi[0], DV); case(f"=QUARTILE.INC({A},3)", qi[2], DV); case(f"=QUARTILE.EXC({A},1)", qe[0], DV); case(f"=PERCENTILE({A},0.75)", qi[2], DV); case(f"=PERCENTILE.INC({A},0.25)", qi[0], DV); case(f"=PERCENTILE.EXC({A},0.75)", qe[2], DV)
case(f"=PERCENTRANK({A},15)", 0.5, DV); case(f"=PERCENTRANK.INC({A},12)", math.floor((2 + 4/7)/6*1000)/1000, DV); case(f"=RANK(8,{A})", 5, DV); case(f"=RANK.EQ(8,{A},1)", 2, DV); case(f"=RANK.AVG(8,{A})", 5.5, DV); case("=MODE.MULT({1,2,2,3,3})", [[2], [3]]); case(f"=TRIMMEAN({A},0.3)", st.mean(sorted(V)[1:-1]), DV); case(f"=FREQUENCY({A},{{10;20}})", [[3], [2], [2]], DV)
slope, inter = st.linear_regression(V, W); r = st.correlation(V, W)
case(f"=SLOPE({B},{A})", slope, DV); case(f"=INTERCEPT({B},{A})", inter, DV); case(f"=CORREL({A},{B})", r, DV); case(f"=PEARSON({A},{B})", r, DV); case(f"=RSQ({B},{A})", r*r, DV); case(f"=COVARIANCE.S({A},{B})", st.covariance(V, W), DV); case(f"=COVARIANCE.P({A},{B})", st.covariance(V, W)*6/7, DV); case(f"=COVAR({A},{B})", st.covariance(V, W)*6/7, DV)
sse = sum((y - inter - slope*x)**2 for x, y in zip(V, W)); case(f"=STEYX({B},{A})", math.sqrt(sse/(n-2)), DV); case(f"=FORECAST(30,{B},{A})", inter+30*slope, DV); case(f"=FORECAST.LINEAR(1,{B},{A})", inter+slope, DV)
sxx = sum((x-mu)**2 for x in V); sst = sum((y-st.mean(W))**2 for y in W); s2 = sse/(n-2)
case(f"=LINEST({B},{A},TRUE,TRUE)", [[slope, inter], [math.sqrt(s2/sxx), math.sqrt(s2*(1/n+mu*mu/sxx))], [1-sse/sst, math.sqrt(s2)], [(sst-sse)/s2, n-2], [sst-sse, sse]], DV)
case(f"=TREND({B},{A},{{50;60}})", [[inter+50*slope], [inter+60*slope]], DV)
case("=PROB({1;2;3},{0.2;0.3;0.5},2,3)", 0.8); case("=ENTROPY(1,1,2)", 1.5)

# ---- distributions
for z in (-3.1, -0.4, 0, 1.7):
    case(f"=NORM.S.DIST({z},TRUE)", N.cdf(z), tol=1e-13); case(f"=NORM.S.DIST({z},FALSE)", N.pdf(z)); case(f"=NORM.DIST({z},1,2,TRUE)", st.NormalDist(1, 2).cdf(z), tol=1e-13); case(f"=NORMDIST({z},1,2,FALSE)", st.NormalDist(1, 2).pdf(z)); case(f"=GAUSS({z})", N.cdf(z)-0.5, tol=1e-13); case(f"=PHI({z})", N.pdf(z))
for p in (1e-6, 0.025, 0.5, 0.8413, 0.999):
    case(f"=NORM.S.INV({p})", N.inv_cdf(p), tol=1e-9); case(f"=NORMSINV({p})", N.inv_cdf(p), tol=1e-9); case(f"=NORM.INV({p},5,3)", 5+3*N.inv_cdf(p), tol=1e-9); case(f"=NORMINV({p},5,3)", 5+3*N.inv_cdf(p), tol=1e-9); case(f"=LOGNORM.INV({p},0.2,0.5)", math.exp(0.2+0.5*N.inv_cdf(p)), tol=1e-9)
case("=STANDARDIZE(42,40,1.5)", 2/1.5); case("=FISHER(0.75)", math.atanh(0.75)); case("=FISHERINV(0.97)", math.tanh(0.97)); case("=CONFIDENCE.NORM(0.05,2.5,50)", N.inv_cdf(0.975)*2.5/math.sqrt(50)); case("=LOGNORM.DIST(4,3.5,1.2,TRUE)", N.cdf((math.log(4)-3.5)/1.2)); case("=LOGNORM.DIST(4,3.5,1.2,FALSE)", N.pdf((math.log(4)-3.5)/1.2)/(1.2*4))
def tpdf(t, d): return math.exp(math.lgamma((d+1)/2)-math.lgamma(d/2))/math.sqrt(d*math.pi)*(1+t*t/d)**(-(d+1)/2)
def tcdf(t, d): return 0.5 + simpson(lambda x: tpdf(x, d), 0, t)
def chipdf(x, d): return x**(d/2-1)*math.exp(-x/2)/(2**(d/2)*math.gamma(d/2)) if x > 0 else (0.5 if d == 2 else 0)
def chicdf(x, d): return 1 - math.exp(-x/2)*sum((x/2)**k/math.factorial(k) for k in range(d//2)) if d % 2 == 0 else math.erf(math.sqrt(x/2)) - sum(math.exp(-x/2)*(x/2)**(k-0.5)/math.gamma(k+0.5) for k in range(1, (d+1)//2))
def fpdf(x, a, b): return math.exp(a/2*math.log(a/b)+(a/2-1)*math.log(x)-(a+b)/2*math.log(1+a*x/b)-math.lgamma(a/2)-math.lgamma(b/2)+math.lgamma((a+b)/2)) if x > 0 else 0
def fcdf(x, a, b): return simpson(lambda t: fpdf(t, a, b), 0, x)
for t, d in ((1.2, 5), (-0.7, 12), (2.5, 3)):
    case(f"=T.DIST({t},{d},TRUE)", tcdf(t, d), tol=1e-10); case(f"=T.DIST({t},{d},FALSE)", tpdf(t, d)); case(f"=T.DIST.RT({t},{d})", 1-tcdf(t, d), tol=1e-10); case(f"=T.DIST.2T({abs(t)},{d})", 2*(1-tcdf(abs(t), d)), tol=1e-10)
for p, d in ((0.975, 5), (0.1, 8)):
    ti = bisect(lambda x: tcdf(x, d), p, -50, 50); case(f"=T.INV({p},{d})", ti, tol=1e-8); case(f"=T.INV.2T({p},{d})", bisect(lambda x: tcdf(x, d), 1-p/2, -50, 50), tol=1e-8)
case("=CONFIDENCE.T(0.05,2,10)", bisect(lambda x: tcdf(x, 9), 0.975, 0, 50)*2/math.sqrt(10), tol=1e-8)
for x, d in ((3.2, 4), (11, 7), (0.5, 1)):
    case(f"=CHISQ.DIST({x},{d},TRUE)", chicdf(x, d), tol=1e-11); case(f"=CHISQ.DIST({x},{d},FALSE)", chipdf(x, d)); case(f"=CHISQ.DIST.RT({x},{d})", 1-chicdf(x, d), tol=1e-10)
case("=CHISQ.INV(0.9,6)", bisect(lambda x: chicdf(x, 6), 0.9, 0, 100), tol=1e-10); case("=CHISQ.INV.RT(0.05,3)", bisect(lambda x: chicdf(x, 3), 0.95, 0, 100), tol=1e-10)
case("=F.DIST(2.2,5,8,TRUE)", fcdf(2.2, 5, 8), tol=1e-8); case("=F.DIST(2.2,5,8,FALSE)", fpdf(2.2, 5, 8)); case("=F.DIST.RT(2.2,6,8)", 1-fcdf(2.2, 6, 8), tol=1e-8); case("=F.INV(0.9,6,9)", bisect(lambda x: simpson(lambda t: fpdf(t, 6, 9), 0, x, 2000), 0.9, 0, 50), tol=1e-7); case("=F.INV.RT(0.1,6,9)", bisect(lambda x: simpson(lambda t: fpdf(t, 6, 9), 0, x, 2000), 0.9, 0, 50), tol=1e-7)
def bpmf(k, n, p): return float(math.comb(n, k) * Fraction(str(p))**k * (1-Fraction(str(p)))**(n-k))
def bcdf(k, n, p): return float(sum(math.comb(n, j) * Fraction(str(p))**j * (1-Fraction(str(p)))**(n-j) for j in range(k+1)))
for k, n_, p in ((3, 10, 0.4), (40, 100, 0.35)):
    case(f"=BINOM.DIST({k},{n_},{p},FALSE)", bpmf(k, n_, p), tol=1e-10); case(f"=BINOMDIST({k},{n_},{p},TRUE)", bcdf(k, n_, p), tol=1e-10)
case("=BINOM.DIST.RANGE(60,0.75,45,50)", bcdf(50, 60, 0.75)-bcdf(44, 60, 0.75), tol=1e-10); case("=BINOM.INV(20,0.3,0.8)", next(k for k in range(21) if bcdf(k, 20, 0.3) >= 0.8))
case("=NEGBINOM.DIST(10,5,0.25,FALSE)", math.comb(14, 4)*0.25**5*0.75**10); case("=NEGBINOM.DIST(10,5,0.25,TRUE)", sum(math.comb(k+4, 4)*0.25**5*0.75**k for k in range(11)))
case("=POISSON.DIST(4,2.5,FALSE)", math.exp(-2.5)*2.5**4/24); case("=POISSON(4,2.5,TRUE)", math.exp(-2.5)*sum(2.5**k/math.factorial(k) for k in range(5))); case("=EXPON.DIST(0.2,10,TRUE)", 1-math.exp(-2)); case("=EXPONDIST(0.2,10,FALSE)", 10*math.exp(-2))
case("=GAMMA.DIST(10,3,2,TRUE)", chicdf(10, 6), tol=1e-11); case("=GAMMA.DIST(10,3,2,FALSE)", 10**2*math.exp(-5)/(8*2)); case("=GAMMA.INV(0.6,3,2)", bisect(lambda x: chicdf(x, 6), 0.6, 0, 100), tol=1e-10)
bet = lambda x: x**2*(1-x)**3*math.gamma(7)/(math.gamma(3)*math.gamma(4))
case("=BETA.DIST(0.4,3,4,TRUE)", simpson(bet, 0, 0.4), tol=1e-11); case("=BETA.DIST(0.4,3,4,FALSE)", bet(0.4)); case("=BETA.DIST(3,3,4,TRUE,1,6)", simpson(bet, 0, 0.4), tol=1e-11); case("=BETA.INV(0.7,3,4)", bisect(lambda x: simpson(bet, 0, x, 2000), 0.7, 0, 1), tol=1e-9)
case("=WEIBULL.DIST(105,20,100,TRUE)", 1-math.exp(-(1.05**20))); case("=WEIBULL(105,20,100,FALSE)", 20/100*1.05**19*math.exp(-(1.05**20)))
hyp = lambda k: math.comb(8, k)*math.comb(12, 4-k)/math.comb(20, 4)
case("=HYPGEOM.DIST(1,4,8,20,FALSE)", hyp(1), tol=1e-11); case("=HYPGEOM.DIST(2,4,8,20,TRUE)", hyp(0)+hyp(1)+hyp(2), tol=1e-11)
P = [30.02, 29.99, 30.11, 29.97, 30.01, 29.99]; Q = [29.89, 29.93, 29.72, 29.98, 30.02, 29.98]
TD = [[a, b] for a, b in zip(P, Q)]
d_ = [a-b for a, b in zip(P, Q)]; t1 = st.mean(d_)/(st.stdev(d_)/math.sqrt(6)); case("=T.TEST(A1:A6,B1:B6,2,1)", 2*(1-tcdf(abs(t1), 5)), TD, 1e-9)
sp = math.sqrt((st.variance(P)+st.variance(Q))/2); t2 = (st.mean(P)-st.mean(Q))/(sp*math.sqrt(2/6)); case("=T.TEST(A1:A6,B1:B6,1,2)", 1-tcdf(abs(t2), 10), TD, 1e-9)
case("=Z.TEST({3;6;7;8;6;5;4;2;1;9},4)", 1-N.cdf((5.1-4)/(st.stdev([3, 6, 7, 8, 6, 5, 4, 2, 1, 9])/math.sqrt(10)))); case("=CHISQ.TEST({58,35;11,25;10,23},{45.35,47.65;17.56,18.44;16.09,16.91})", 1-chicdf(sum((o-e)**2/e for o, e in ((58, 45.35), (35, 47.65), (11, 17.56), (25, 18.44), (10, 16.09), (23, 16.91))), 2), tol=1e-9)

# ---- text
case('=LEN("héllo")', 5); case('=LEFT("ledger",3)', "led"); case('=RIGHT("ledger",2)', "er"); case('=MID("ledger",2,3)', "edg"); case('=UPPER("aB")', "AB"); case('=LOWER("aB")', "ab"); case('=PROPER("2-way o\'neil street")', "2-Way O'Neil Street"); case('=TRIM("  a   b ")', "a b"); case('=CLEAN("a"&CHAR(7)&"b")', "ab"); case('=EXACT("a","A")', False); case('=REPT("ab",3)', "ababab"); case("=CHAR(65)", "A"); case('=CODE("A")', 65); case("=UNICHAR(8364)", "€"); case('=UNICODE("€")', 8364)
case('=FIND("g","ledger")', 4); case('=FIND("G","ledger")', E("#VALUE!")); case('=SEARCH("G?R","ledger")', 4); case('=SEARCH("~?","a?")', 2); case('=REPLACE("abcdef",2,3,"X")', "aXef"); case('=SUBSTITUTE("aXbXc","X","-",2)', "aXb-c"); case('=SUBSTITUTE("aXbX","X","")', "ab")
case('=TEXT(1234.567,"#,##0.00")', "1,234.57"); case('=TEXT(0.126,"0.0%")', "12.6%"); case('=TEXT(45351,"yyyy-mm-dd ddd")', date(45351).strftime("%Y-%m-%d %a")); case('=TEXT(0.75,"h:mm AM/PM")', "6:00 PM"); case('=TEXT(-5,"0;(0);zero")', "(5)"); case('=TEXT(0,"0;(0);\\z")', "z"); case('=TEXT(1.25,"# ?/?")', "1 1/4"); case('=TEXT(123456,"0.00E+00")', "1.23E+05"); case('=TEXT(1.5,"[h]:mm")', "36:00"); case('=TEXT(1.005,"0.00")', "1.01")
case('=VALUE("$1,234.50")', 1234.5); case('=VALUE("12%")', 0.12); case('=VALUE("2024-02-29")', serial(2024, 2, 29)); case('=VALUE("x")', E("#VALUE!")); case('=NUMBERVALUE("2.500,27",",",".")', 2500.27); case("=FIXED(1234.567,1)", "1,234.6"); case("=FIXED(-1234.567,-2,TRUE)", "-1200"); case("=DOLLAR(-1234.567)", "($1,234.57)"); case('=T("x")', "x"); case("=T(5)", ""); case('=CONCAT("a",{1,2},TRUE)', "a12TRUE"); case('=CONCATENATE("a","b")', "ab"); case('=TEXTJOIN("-",TRUE,{"a","","c"})', "a-c"); case('=TEXTSPLIT("a,b;c",",",";")', [["a", "b"], ["c", E("#N/A")]]); case('=TEXTBEFORE("a-b-c","-",2)', "a-b"); case('=TEXTBEFORE("a-b-c","-",-1)', "a-b"); case('=TEXTAFTER("a-b-c","-")', "b-c"); case('=TEXTAFTER("abc","-")', E("#N/A")); case('=VALUETOTEXT("a",1)', '"a"'); case('=ARRAYTOTEXT({1,"b"},1)', '{1,"b"}')
import re
for s, p in (("order 66 at 12:05", r"(\d+):(\d+)"), ("aaab", r"a{2,}b"), ("foo.bar@x.io", r"^[\w.]+@[a-z]+\.[a-z]{2,3}$"), ("color colour", r"colou?r\b")):
    m = re.search(p, s); case(f'=REGEXTEST("{s}","{p}")', bool(m)); case(f'=REGEXEXTRACT("{s}","{p}")', m.group(0)); case(f'=REGEXREPLACE("{s}","{p}","_")', re.sub(p, "_", s))
case('=REGEXEXTRACT("a1b22","\\d+",1)', [["1"], ["22"]]); case('=REGEXEXTRACT("k=v","(\\w)=(\\w)",2)', [["k", "v"]]); case('=REGEXREPLACE("John Doe","(\\w+) (\\w+)","$2, $1")', "Doe, John"); case('=REGEXTEST("x","(")', E("#VALUE!"))

# ---- information and logic
case("=ISBLANK(A5)", True, D); case("=ISERROR(1/0)", True); case("=ISERR(NA())", False); case("=ISNA(NA())", True); case("=ISNUMBER(A1)", True, D); case("=ISTEXT(A6)", True, D); case("=ISNONTEXT(5)", True); case("=ISLOGICAL(TRUE)", True); case("=ISEVEN(-4)", True); case("=ISODD(3.9)", True); case("=N(TRUE)", 1); case('=TYPE("a")', 2); case("=ERROR.TYPE(1/0)", 2); case("=ISREF(A1)", True); case("=ISFORMULA(A1)", False, D); case("=FORMULATEXT(A1)", E("#N/A"), D); case("=SHEETNAME()", "Sheet1"); case("=LAMBDA(a,b,ISOMITTED(b))(1,)", True)
case("=TRUE()", True); case("=FALSE()", False); case("=AND(TRUE,1)", True); case("=OR(FALSE,0)", False); case("=XOR(TRUE,TRUE,TRUE)", True); case("=NOT(FALSE)", True); case('=IF(2>1,"y","n")', "y"); case("=IF({1,0},5,6)", [[5, 6]]); case("=IFERROR(1/0,7)", 7); case("=IFNA(NA(),8)", 8); case("=IFS(FALSE,1,TRUE,2)", 2); case("=IFS(FALSE,1)", E("#N/A")); case('=SWITCH(2,1,"a",2,"b","z")', "b"); case('=SWITCH(9,1,"a","z")', "z"); case("=CHOOSE(2,10,20)", 20)

# ---- dates
for y, m, d in ((2024, 2, 29), (1999, 12, 31), (2100, 3, 1)):
    s = serial(y, m, d); w = dt.date(y, m, d)
    case(f"=DATE({y},{m},{d})", s); case(f"=YEAR({s})", y); case(f"=MONTH({s})", m); case(f"=DAY({s})", d); case(f"=WEEKDAY({s},2)", w.isoweekday()); case(f"=WEEKDAY({s})", w.isoweekday() % 7 + 1); case(f"=ISOWEEKNUM({s})", w.isocalendar()[1]); case(f"=WEEKNUM({s},21)", w.isocalendar()[1]); case(f"=WEEKNUM({s})", int(w.strftime("%U")) + (0 if dt.date(y, 1, 1).isoweekday() == 7 else 1))
case("=DATE(1900,2,29)", 60); case("=DATE(1900,3,1)", 61); case("=DAY(60)", 29); case("=MONTH(59)", 2); case("=DATE(2024,14,1)", serial(2025, 2, 1)); case("=DATE(2024,1,0)", serial(2023, 12, 31)); case("=TIME(27,30,0)", 3.5/24); case("=HOUR(0.78)", 18); case("=MINUTE(0.78)", 43); case("=SECOND(0.78)", 12); case('=DATEVALUE("22-Aug-2011")', serial(2011, 8, 22)); case('=TIMEVALUE("2:24 AM")', 0.1)
case(f"=EDATE({serial(2024,1,31)},1)", serial(2024, 2, 29)); case(f"=EOMONTH({serial(2024,1,15)},-11)", serial(2023, 2, 28)); case("=DAYS(100,58)", 42); case(f"=DAYS360({serial(2011,1,30)},{serial(2011,3,31)})", 60); case(f"=DAYS360({serial(2011,1,31)},{serial(2011,12,31)},TRUE)", 330)
a, b = serial(2012, 1, 1), serial(2012, 7, 30)
case(f"=YEARFRAC({a},{b})", (6*30+29)/360); case(f"=YEARFRAC({a},{b},1)", (b-a)/366); case(f"=YEARFRAC({a},{b},2)", (b-a)/360); case(f"=YEARFRAC({a},{b},3)", (b-a)/365); case(f"=YEARFRAC({a},{b},4)", 209/360)
case(f'=DATEDIF({serial(2001,6,1)},{serial(2002,8,15)},"d")', 440); case(f'=DATEDIF({serial(2001,6,1)},{serial(2002,8,15)},"ym")', 2); case(f'=DATEDIF({serial(2001,6,1)},{serial(2002,8,15)},"md")', 14); case(f'=DATEDIF({serial(2001,6,1)},{serial(2002,8,15)},"yd")', 75); case(f'=DATEDIF({serial(2001,6,1)},{serial(2002,8,15)},"y")', 1)
def nwd(a, b, off, hol=()): return sum(1 for k in range(a, b+1) if date(k).weekday() not in off and k not in hol)
a, b = serial(2024, 2, 1), serial(2024, 4, 15); hol = serial(2024, 3, 29)
case(f"=NETWORKDAYS({a},{b},{hol})", nwd(a, b, (5, 6), (hol,))); case(f"=NETWORKDAYS.INTL({a},{b},7)", nwd(a, b, (4, 5))); case(f'=NETWORKDAYS.INTL({a},{b},"0000001")', nwd(a, b, (6,)))
def wd(a, k, off):
    while k: a += 1; k -= date(a).weekday() not in off
    return a
case(f"=WORKDAY({a},30)", wd(a, 30, (5, 6))); case(f"=WORKDAY.INTL({a},30,11)", wd(a, 30, (6,)))

# ---- lookup
L = [[10, "ant"], [20, "bee"], [30, "cat"], [40, "dog"]]
case('=MATCH(30,A1:A4,0)', 3, L); case('=MATCH(35,A1:A4)', 3, L); case('=MATCH(25,{40;30;20},-1)', 2); case('=MATCH("b*",B1:B4,0)', 2, L); case('=MATCH(5,A1:A4)', E("#N/A"), L); case('=XMATCH(25,A1:A4,-1)', 2, L); case('=XMATCH(25,A1:A4,1,2)', 3, L); case('=XMATCH(25,{40;30;20},1,-2)', 2); case('=XLOOKUP("cat",B1:B4,A1:A4)', 30, L); case('=XLOOKUP(25,A1:A4,B1:B4,"none")', "none", L); case('=XLOOKUP(25,A1:A4,B1:B4,,1)', "cat", L); case('=XLOOKUP(20,A1:A4,A1:B4)', [[20, "bee"]], L); case('=XLOOKUP("?o*",B1:B4,A1:A4,,2)', 40, L); case('=XLOOKUP(2,{1,2,2,3},{"a","b","c","d"},,0,-1)', "c")
case('=VLOOKUP(20,A1:B4,2,FALSE)', "bee", L); case('=VLOOKUP(39,A1:B4,2)', "cat", L); case('=VLOOKUP(20,A1:B4,3,FALSE)', E("#REF!"), L); case('=HLOOKUP(2,{1,2,3;"a","b","c"},2,FALSE)', "b"); case('=LOOKUP(25,A1:A4,B1:B4)', "bee", L); case('=INDEX(A1:B4,3,2)', "cat", L); case('=INDEX(A1:B4,0,1)', [[10], [20], [30], [40]], L); case('=INDEX({5,6,7},2)', 6); case('=INDEX(A1:B4,9,1)', E("#REF!"), L); case('=SUM(OFFSET(A1,1,0,2))', 50, L); case('=INDIRECT("B"&3)', "cat", L); case('=INDIRECT("R2C1",FALSE)', 20, L); case("=ROW(B7)", 7); case("=COLUMN(C1)", 3); case("=ROWS(A1:B4)", 4); case("=COLUMNS({1,2,3})", 3); case("=ADDRESS(5,28)", "$AB$5"); case('=ADDRESS(2,3,4,TRUE,"My Sheet")', "'My Sheet'!C2"); case("=ADDRESS(2,3,2,FALSE)", "R2C[3]"); case("=ANCHORARRAY(A1)", E("#REF!"), L)

# ---- arrays
case("=SEQUENCE(2,3,10,-2)", [[10, 8, 6], [4, 2, 0]]); case("=TRANSPOSE({1,2;3,4})", [[1, 3], [2, 4]]); case('=FILTER({1;2;3;4},{1;0;1;0})', [[1], [3]]); case('=FILTER({1;2},{0;0},"none")', "none"); case('=FILTER({1;2},{0;0})', E("#CALC!")); case('=SORT({3;1;2},1,-1)', [[3], [2], [1]]); case('=SORT({3,"b";1,"c";2,"a"},2)', [[2, "a"], [3, "b"], [1, "c"]]); case('=SORTBY({"x";"y";"z"},{3;1;2})', [["y"], ["z"], ["x"]]); case('=UNIQUE({1;2;1;3;2})', [[1], [2], [3]]); case('=UNIQUE({1;2;1;3;2},,TRUE)', 3); case('=UNIQUE({"a";"A"})', "a"); case("=TAKE({1,2,3;4,5,6},1,-2)", [[2, 3]]); case("=DROP({1,2,3;4,5,6},1,1)", [[5, 6]]); case("=CHOOSEROWS({1;2;3},-1,1)", [[3], [1]]); case("=CHOOSECOLS({1,2,3},3,1)", [[3, 1]]); case("=EXPAND({1},2,2,0)", [[1, 0], [0, 0]]); case("=VSTACK({1,2},{3})", [[1, 2], [3, E("#N/A")]]); case("=HSTACK({1;2},{3;4})", [[1, 3], [2, 4]]); case("=TOCOL({1,2;3,4},,TRUE)", [[1], [3], [2], [4]]); case("=TOROW({1,2;3,4})", [[1, 2, 3, 4]]); case("=WRAPROWS({1,2,3},2,0)", [[1, 2], [3, 0]]); case("=WRAPCOLS({1,2,3},2,0)", [[1, 3], [2, 0]])
case("=MAP({1,2,3},LAMBDA(x,x*x))", [[1, 4, 9]]); case("=REDUCE(0,{1,2,3},LAMBDA(a,x,a+x))", 6); case("=SCAN(0,{1,2,3},LAMBDA(a,x,a+x))", [[1, 3, 6]]); case("=BYROW({1,2;3,4},LAMBDA(r,SUM(r)))", [[3], [7]]); case("=BYROW({1,2;3,4},SUM)", [[3], [7]]); case("=BYCOL({1,2;3,4},LAMBDA(c,MAX(c)))", [[3, 4]]); case("=MAKEARRAY(2,2,LAMBDA(r,c,r*10+c))", [[11, 12], [21, 22]]); case("=LET(x,3,y,x*2,x+y)", 9); case("=LET(f,LAMBDA(g,n,IF(n<2,1,n*g(g,n-1))),f(f,10))", 3628800); case('=GROUPBY({"b";"a";"b"},{1;2;3},SUM)', [["a", 2], ["b", 4], ["Total", 6]]); case('=PIVOTBY({"b";"a";"b"},{"x";"y";"y"},{1;2;3},SUM)', [["", "x", "y", "Total"], ["a", "", 2, 2], ["b", 1, 3, 4], ["Total", 1, 5, 6]])

# ---- finance
i, n_, pv = 0.06/12, 360, 200000; pay = -pv*i/(1-(1+i)**-n_)
case("=PMT(0.06/12,360,200000)", pay); case("=PMT(0,10,1000)", -100); case("=PMT(0.08/12,10,10000,0,1)", -10000*(0.08/12)/(1-(1+0.08/12)**-10)/(1+0.08/12)); case("=FV(0.06/12,10,-200,-500,1)", 500*1.005**10+200*(1.005**10-1)/0.005*1.005); case("=PV(0.08/12,240,-500)", 500*(1-(1+0.08/12)**-240)/(0.08/12)); case("=NPER(0.01,-100,1000)", math.log(100/(100-1000*0.01))/math.log(1.01)); case("=NPER(0,-100,1000)", 10)
bal = pv; ip, pp = [], []
for k in range(1, 25): I = bal*i; ip.append(-I); pp.append(pay+I); bal = bal+I+pay
case("=IPMT(0.06/12,1,360,200000)", ip[0]); case("=IPMT(0.06/12,24,360,200000)", ip[23]); case("=PPMT(0.06/12,24,360,200000)", pp[23]); case("=CUMIPMT(0.06/12,360,200000,13,24,0)", sum(ip[12:24])); case("=CUMPRINC(0.06/12,360,200000,1,12,0)", sum(pp[:12])); case("=ISPMT(0.1/12,1,36,8000000)", -8000000*0.1/12*(1-1/36)); case("=RATE(48,-200,8000)", bisect(lambda x: -(200*(1-(1+x)**-48)/x), -8000, 1e-6, 1), tol=1e-10)
F = [-70000, 12000, 15000, 18000, 21000, 26000]; npv = lambda r, v: sum(c/(1+r)**k for k, c in enumerate(v))
case("=NPV(0.1,-10000,3000,4200,6800)", npv(0.1, [-10000, 3000, 4200, 6800])/1.1); case("=IRR({-70000,12000,15000,18000,21000,26000})", bisect(lambda r: -npv(r, F), 0, -0.5, 1), tol=1e-10); case("=MIRR({-120000,39000,30000,21000,37000,46000},0.1,0.12)", (sum(c*1.12**(4-k) for k, c in enumerate([39000, 30000, 21000, 37000, 46000]))/120000)**(1/5)-1)
XV = [-10000, 2750, 4250, 3250, 2750]; XD = [serial(2008, 1, 1), serial(2008, 3, 1), serial(2008, 10, 30), serial(2009, 2, 15), serial(2009, 4, 1)]
xnpv = lambda r: sum(c/(1+r)**((d-XD[0])/365) for c, d in zip(XV, XD)); XT = [[c, d] for c, d in zip(XV, XD)]
case("=XNPV(0.09,A1:A5,B1:B5)", xnpv(0.09), XT); case("=XIRR(A1:A5,B1:B5)", bisect(lambda r: -xnpv(r), 0, -0.5, 2), XT, 1e-10); case("=XIRR({1;2},{1;2})", E("#NUM!"))
case("=EFFECT(0.0525,4)", (1+0.0525/4)**4-1); case("=NOMINAL(0.053543,4)", 4*((1.053543)**0.25-1)); case("=RRI(96,10000,11000)", 1.1**(1/96)-1); case("=PDURATION(0.025,2000,2200)", math.log(1.1)/math.log(1.025)); case("=SLN(30000,7500,10)", 2250); case("=SYD(30000,7500,10,1)", 22500*10*2/110); case("=DDB(2400,300,10,2)", 2400*0.8*0.2); case("=DDB(2400,300,10,10)", max(0, min(2400*0.8**9*0.2, 2400*0.8**9-300))); rr = round(1-(100000/1000000)**(1/6), 3); case("=DB(1000000,100000,6,1,7)", 1000000*rr*7/12); case("=DB(1000000,100000,6,2,7)", (1000000-1000000*rr*7/12)*rr); case("=DOLLARDE(1.02,16)", 1.125); case("=DOLLARFR(1.125,16)", 1.02); case("=FVSCHEDULE(1,{0.09,0.11,0.1})", 1.09*1.11*1.1)

# ---- operators and coercion
case("=-2^2", 4); case("=2^3^2", 64); case("=10%", 0.1); case("=1&2", "12"); case('="3"+1', 4); case('="x"+1', E("#VALUE!")); case("=1/0", E("#DIV/0!")); case('="a"="A"', True); case('=TRUE>"z"', True); case('="a">5', True); case("=1E308*10", E("#NUM!")); case("={1,2}+{10;20}", [[11, 12], [21, 22]]); case("={1,2,3}+{1,2}", [[2, 4, E("#N/A")]]); case("=TRUE+TRUE", 2); case("=NOPE(1)", E("#NAME?")); case("=1=1.0", True); case("=A1", 0); case('=""=A1', True); case("=0=A1", True); case("=5&A1", "5")

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tests", "reference.json")
json.dump(C, open(out, "w"), ensure_ascii=False, separators=(",", ":"))
print(len(C), "cases")
