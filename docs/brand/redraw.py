"""Rebuild the logo from exact geometry (circles, straight cuts) measured on the supplied raster logo.
Writes voxigon-symbol.svg and voxigon-logo.svg to the current directory.
"""
import math
OX,OY=142,141
C=(201,201); R=201
A=(239.47-OX,301.10-OY); B=(320.37-OX,315.25-OY)
def hit(p,deg):
    dx,dy=math.cos(math.radians(deg)),math.sin(math.radians(deg))
    fx,fy=p[0]-C[0],p[1]-C[1]; b=fx*dx+fy*dy; c=fx*fx+fy*fy-R*R; t=-b+math.sqrt(b*b-c)
    return (p[0]+t*dx,p[1]+t*dy)
a1=hit(A,156.555-180); a2=hit(A,67.277); b1=hit(B,150.676-180); b2=hit(B,61.855)
f=lambda p:f"{p[0]:.2f} {p[1]:.2f}"
# large piece: rim from a1 counter-clockwise over the top/left to a2, then corner A
sym=f"M{f(a1)}A{R} {R} 0 1 0 {f(a2)}L{f(A)}Z M{f(b1)}A{R} {R} 0 0 1 {f(b2)}L{f(B)}Z"
P=lambda pts:"M"+"L".join(f"{x-OX:g} {y-OY:g}" for x,y in pts)+"Z"
def circ(cx,cy,r,sweep):
    cx-=OX; cy-=OY
    return f"M{cx-r:g} {cy:g}A{r:g} {r:g} 0 1 {sweep} {cx+r:g} {cy:g}A{r:g} {r:g} 0 1 {sweep} {cx-r:g} {cy:g}Z"
v=P([(609,267),(655,267),(711,385.5),(767,267),(813,267),(728.5,435),(693.5,435)])
o1=circ(906,351.5,90,1)+circ(906,351.5,51.8,0)
x=P([(1007.5,267),(1055,267),(1096.5,321.5),(1138,267),(1185.5,267),(1121,351),(1187,435),(1139.5,435),(1096.5,380.5),(1053.5,435),(1006,435),(1072,351)])
i=P([(1215,267),(1254.5,267),(1254.5,435),(1215,435)])+circ(1234.75,219.2,23.6,1)
X=lambda n:f"{n-OX:g}"; Y=lambda n:f"{n-OY:g}"
g=circ(1377.4,352,90,1)+circ(1382,352,53.5,0)+f"M{X(1438.5)} {Y(267)}H{X(1479)}V{Y(416)}A98 98 0 0 1 {X(1381)} {Y(514)}A114.5 114.5 0 0 1 {X(1294.5)} {Y(474.5)}L{X(1321)} {Y(448.5)}A69.5 69.5 0 0 0 {X(1377.5)} {Y(476.5)}A61 61 0 0 0 {X(1438.5)} {Y(415.5)}Z"
o2=circ(1597.4,352.5,90,1)+circ(1597.4,352.5,51.8,0)
n=f"M{X(1717)} {Y(435)}V{Y(267)}H{X(1756.5)}V{Y(289.1)}A70 70 0 0 1 {X(1881)} {Y(333)}V{Y(435)}H{X(1842)}V{Y(340)}A42.6 42.6 0 0 0 {X(1756.8)} {Y(340)}V{Y(435)}Z"
word=v+o1+x+i+g+o2+n
open('voxigon-symbol.svg','w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 402 402" role="img" aria-label="voxigon"><path fill="currentColor" d="{sym}"/></svg>\n')
open('voxigon-logo.svg','w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1740 402" role="img" aria-label="voxigon"><path fill="currentColor" d="{sym}{word}"/></svg>\n')
