# Makes public/storytime.mp3: three Mac voices saying "Story time!", pulled onto the notes of a C chord, over soft bells.
# Needs macOS `say`, ffmpeg and numpy. Before the app goes public, check the terms for Apple's voices or record people.
# The app uses "trio" (called A when we compared them). Paused, to pick up later: something still feels a little off, perhaps wanting a higher pitch.
# Tried: high (B, high E on top), up (One, all of it a fourth higher), step (Two, "time" one note up), sixth (Three, 1950s chord).
# Next idea: hit "time" cleanly, without the slide up into the note (the .09 in p2).
import numpy as np,subprocess,wave,sys
SR=44100
def load(v):
    subprocess.run(['say','-v',v,'-r','125','-o',f'{v}.aiff','Story time!'],check=True);subprocess.run(['ffmpeg','-v','error','-y','-i',f'{v}.aiff','-ac','1','-ar',str(SR),f'{v}.wav'],check=True)
    w=wave.open(f'{v}.wav');x=np.frombuffer(w.readframes(w.getnframes()),'<i2')/32768.;return x/np.abs(x).max()
def f0s(x,lo=90,hi=420,hop=220,win=1600):
    out=[]
    for i in range(0,len(x)-win*2,hop):
        a=x[i:i+win];e=np.sqrt((a*a).mean());r=[];L=range(int(SR/hi),int(SR/lo))
        if e<.02: out.append((i+win//2,0,0,e));continue
        n=win*2;S=np.fft.rfft(np.r_[a-a.mean(),np.zeros(n-win)],n*2);ac=np.fft.irfft(abs(S)**2)[:SR//lo];nm=ac/ac[0]/(1-np.arange(len(ac))/win);k=np.arange(SR//hi,SR//lo-1);m=nm[k];p=[j for j in range(1,len(m)-1) if m[j]>m[j-1] and m[j]>=m[j+1]]
        if not p: out.append((i+win//2,0,0,e));continue
        top=max(m[j] for j in p);j=next(j for j in p if m[j]>.88*top);out.append((i+win//2,SR/k[j],m[j],e))
    return out
def voiced(F):
    segs=[];cur=None
    for t,f,c,e in F:
        if c>.6 and e>.04:
            if cur is None: cur=[t,t]
            cur[1]=t
        elif cur and t-cur[1]>SR*.025: segs.append(cur);cur=None
    if cur: segs.append(cur)
    return [s for s in segs if s[1]-s[0]>SR*.06]
def marks(x,F,a,b):
    T=np.array([f[0] for f in F]);V=np.array([f[1] if f[2]>.5 else np.nan for f in F]);ok=~np.isnan(V);per=lambda t:SR/np.interp(t,T[ok],V[ok])
    p=per(a);i=int(a)+int(np.argmax(x[int(a):int(a+p)]));out=[(i,p)]
    while True:
        p=per(i);l,h=int(i+.8*p),int(i+1.2*p)
        if h>=b or h+int(p)>=len(x):break
        i=l+int(np.argmax(x[l:h]));out.append((i,per(i)))
    return out
def psola(x,M,dur,pitch,warp):
    n=int(dur*SR);y=np.zeros(n+4000);w=np.zeros(n+4000);t=0.;pos=np.array([m[0] for m in M]);a,b=pos[0],pos[-1]
    while t<n:
        f=pitch(t/SR);s=a+(b-a)*warp(t/n);k=int(np.argmin(abs(pos-s)));c,p=M[k];p=int(p);l=max(0,c-p);g=x[l:c+p];h=np.hanning(len(g));o=int(t)-(c-l)
        if o<0: g=g[-o:];h=h[-o:];o=0
        y[o:o+len(g)]+=g*h;w[o:o+len(g)]+=h*h if 0 else h;t+=SR/f
    return y[:n]/np.maximum(w[:n],.6)
def fade(y,a,b):
    a,b=int(a*SR),int(b*SR);y=y.copy();y[:a]*=np.linspace(0,1,a);y[len(y)-b:]*=np.linspace(1,0,b);return y
def sing(v,notes,seed,late=0):
    x=load(v);F=f0s(x);S=voiced(F);print(v,'len',round(len(x)/SR,2),'voiced',[(round(a/SR,2),round(b/SR,2)) for a,b in S],'f0',round(np.median([f[1] for f in F if f[2]>.6])))
    s1=S[0];s2=S[-1];rng=np.random.default_rng(seed);ph=rng.uniform(0,6.28);n1,n2,n3=notes
    lead=np.flatnonzero(abs(x)>.02)[0];on=x[lead:s1[0]];mid=x[s1[1]:s2[0]] if len(S)>1 else np.zeros(1)
    M1=marks(x,F,*s1);M2=marks(x,F,*s2);D1,D2=.46,.68
    def p1(t): return n1*(.94+.06*min(1,t/.05)) if t<.23 else n1+(n2-n1)*min(1,(t-.23)/.05)
    def p2(t): return n3*(1-.09*np.exp(-t/.045))*(1+.013*min(1,max(0,t-.2)/.2)*np.sin(2*np.pi*5.6*t+ph))
    hold=lambda u: np.interp(u,[0,.1,.62,.86,1],[0,.16,.4,.74,1]) # sit on the "ah", then close to "eem"
    A=psola(x,M1,D1,p1,lambda u:u);B=psola(x,M2,D2,p2,hold)
    rm=lambda z:np.sqrt((z*z).mean());A*=.2/rm(A);B*=.2/rm(B)
    on=on[-int(.2*SR):]*.75;g=mid[-int(.09*SR):]*1.0
    return on,fade(A,.006,.012),g,fade(B,.006,.14),late
def place(parts,out,t1,gain,pan):
    on,A,g,B,late=parts
    def put(y,t):
        i=int((t+late)*SR);out[0][i:i+len(y)]+=y*gain*np.cos(pan);out[1][i:i+len(y)]+=y*gain*np.sin(pan)
    put(on,t1-len(on)/SR);put(A,t1);t2=t1+.55;put(g,t2-len(g)/SR);put(B,t2)
C4,E4,F4,G4,A4,C5=261.6,329.6,349.2,392.,440.,523.3
LOW=[(G4,A4,C5),(E4,F4,G4),(C4,C4,E4)];HIGH=[(G4,A4,2*E4),(E4,F4,C5),(C4,C4,G4)] # HIGH: the low E comes out and a high E goes on top
D5,B4=587.3,493.9
STEP=[(G4,A4,D5),(E4,F4,B4),(C4,C4,G4)];SIXTH=[(G4,A4,2*E4),(E4,F4,C5),(C4,C4,A4)]
CB=(C4,G4,C5,2*E4,2*G4,2*C5);GB=(G4/2,G4,B4,D5,2*G4,2*B4) # bells under "time"
def make(name,cast,k=1.,H=LOW,tb=CB):
    out=np.zeros((2,int(2.1*SR)))
    for i,(v,h) in enumerate(zip(cast,H)): place(sing(v,[q*k for q in h],i,[0,.008,.014][i]),out,.24,[.5,.42,.46][i],[.78,.45,1.12][i])
    t=np.arange(out.shape[1])/SR # soft vibraphone under it
    for f,at in [(C4,.24),(E4,.24),(G4,.24),(F4,.47),(A4,.47),*zip(tb,(.79,.79,.79,.88,.97,1.06))]:
        d=t-at;e=np.where(d>0,np.exp(-d/.45)*np.minimum(1,d/.004),0)*(1+.25*np.sin(2*np.pi*6*t));out+=.035*e*(np.sin(2*np.pi*f*k*d)+.2*np.sin(2*np.pi*4*f*k*d)*np.exp(-np.maximum(d,0)/.1))
    wet=out.copy() # a small room
    for ms,g in [(23,.2),(37,.17),(53,.13),(79,.1),(113,.07),(151,.05)]:
        n=int(ms*SR/1000);wet[:,n:]+=g*out[::-1,:-n]
    wet=np.tanh(wet*1.15);wet*=.85/abs(wet).max();o=(wet.T*32767).astype('<i2');w=wave.open(name+'.wav','wb');w.setnchannels(2);w.setsampwidth(2);w.setframerate(SR);w.writeframes(o.tobytes());w.close();return wet
if __name__=='__main__':
    V=['Samantha','Karen','Tessa']
    for n,c,k,H,tb in [('trio',V,1.,LOW,CB),('high',V,1.,HIGH,CB),('up',V,2**(5/12),LOW,CB),('step',V,1.,STEP,GB),('sixth',V,1.,SIXTH,CB)]:
        w=make(n,c,k,H,tb);m=w.mean(0);seg=m[int(1.0*SR):int(1.4*SR)];S=abs(np.fft.rfft(seg*np.hanning(len(seg)),SR*2));f=np.arange(len(S))/2;pk=[(round(f[i]),round(S[i]/S.max(),2)) for i in range(400,3000) if S[i]==S[max(0,i-25):i+26].max() and S[i]>.12*S.max()];print(n,pk[:10])
