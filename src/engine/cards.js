export const ranks = 'AKQJT98765432';
export const hands = [...ranks].flatMap((a,i)=>[...ranks].map((b,j)=> i===j?a+b:i<j?a+b+'s':b+a+'o'));
export function handOf(a,b){const ra=Math.floor(a/4),rb=Math.floor(b/4);return ranks[Math.min(ra,rb)]+ranks[Math.max(ra,rb)]+(ra===rb?'':a%4===b%4?'s':'o');}
export function score(cards){
 const counts=Array(15).fill(0),suits=[[],[],[],[]];for(const c of cards){let r=14-Math.floor(c/4);counts[r]++;suits[c%4].push(r);}
 const straight=rs=>{const set=new Set(rs);if(set.has(14))set.add(1);for(let h=14;h>=5;h--)if([0,1,2,3,4].every(d=>set.has(h-d)))return h;return 0;};
 const pack=(cat,rs)=>[cat,...rs,...Array(5-rs.length).fill(0)].reduce((a,b)=>a*15+b,0);
 const groups=Array.from({length:13},(_,i)=>14-i).filter(r=>counts[r]).sort((a,b)=>counts[b]-counts[a]||b-a);
 const flush=suits.find(s=>s.length>=5);if(flush&&straight(flush))return pack(8,[straight(flush)]);
 if(counts[groups[0]]===4)return pack(7,[groups[0],Math.max(...groups.filter(r=>r!==groups[0]))]);
 if(counts[groups[0]]>=3&&counts[groups[1]]>=2)return pack(6,groups.slice(0,2));
 if(flush)return pack(5,flush.sort((a,b)=>b-a).slice(0,5));
 const st=straight(groups);if(st)return pack(4,[st]);
 if(counts[groups[0]]===3)return pack(3,[groups[0],...groups.slice(1).sort((a,b)=>b-a).slice(0,2)]);
 const pairs=groups.filter(r=>counts[r]===2);if(pairs.length>=2)return pack(2,[...pairs.slice(0,2),...groups.filter(r=>!pairs.slice(0,2).includes(r)).sort((a,b)=>b-a).slice(0,1)]);
 if(pairs.length)return pack(1,[pairs[0],...groups.filter(r=>r!==pairs[0]).sort((a,b)=>b-a).slice(0,3)]);
 return pack(0,groups.slice(0,5));
}
export const suits='shdc', symbols='♠♥♦♣';
export const name=c=>ranks[Math.floor(c/4)]+suits[c%4];
export function parseCards(text){const compact=text.replace(/[\s,]/g,'');if(!/^(?:[2-9TJQKA][shdc])*$/i.test(compact))throw Error('카드는 As Kh 7d 형식으로 입력하세요.');const cs=(compact.match(/../g)||[]).map(x=>ranks.indexOf(x[0].toUpperCase())*4+suits.indexOf(x[1].toLowerCase()));if(new Set(cs).size!==cs.length)throw Error('중복된 카드입니다.');return cs;}
export const key=cs=>[...cs].sort((a,b)=>a-b).join('-');
export const combos=Array.from({length:52},(_,a)=>Array.from({length:51-a},(_,i)=>[a,a+i+1])).flat();
export const random=seed=>()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};
export function rangeWeights(text){const w=Object.fromEntries(hands.map(h=>[h,0]));const exact={};for(const raw of text.trim().split(/[\s,;]+/).filter(Boolean)){const [t,v]=raw.split(':');const f=v===undefined?1:Number(v)/100;if(!Number.isFinite(f)||f<0||f>1)throw Error('범위 가중치는 0~100입니다.');let list=[];if(t==='*')list=hands;else if(/^[2-9TJQKA][shdc][2-9TJQKA][shdc]$/i.test(t)){const c=parseCards(t);exact[key(c)]=f;continue;}else if(t.endsWith('+')){const h=t.slice(0,-1);if(!hands.includes(h))throw Error('잘못된 범위: '+t);list=hands.filter(x=>h.length===2?x.length===2&&ranks.indexOf(x[0])<=ranks.indexOf(h[0]):x[0]===h[0]&&x[2]===h[2]&&ranks.indexOf(x[1])<=ranks.indexOf(h[1]));}else if(t.includes('-')){const [a,b]=t.split('-');if(!hands.includes(a)||!hands.includes(b)||a.length!==b.length||(a.length>2&&(a[0]!==b[0]||a[2]!==b[2])))throw Error('잘못된 범위 구간: '+t);list=hands.filter(h=>{const k=h.length===2?0:1;return h.length===a.length&&(k===0||(h[0]===a[0]&&h[2]===a[2]))&&ranks.indexOf(h[k])>=Math.min(ranks.indexOf(a[k]),ranks.indexOf(b[k]))&&ranks.indexOf(h[k])<=Math.max(ranks.indexOf(a[k]),ranks.indexOf(b[k]));});}else if(hands.includes(t))list=[t];else throw Error('잘못된 범위: '+t);for(const h of list)w[h]=f;}return {w,exact};}
export function expandRange(text,board=[]){const {w,exact}=rangeWeights(text);return combos.filter(c=>!c.some(x=>board.includes(x))).map(c=>({cards:c,key:key(c),hand:handOf(...c),weight:exact[key(c)]??w[handOf(...c)]})).filter(c=>c.weight>0);}
export const compatible=(a,b)=>!a.some(c=>b.includes(c));
export function category(cards){return ['High card','One pair','Two pair','Three of a kind','Straight','Flush','Full house','Four of a kind','Straight flush'][Math.floor(score(cards)/15**5)];}
export function runout(board,holes,rng){const used=new Set([...board,...holes.flat()]),out=[...board];while(out.length<5){const c=Math.floor(rng()*52);if(!used.has(c)){used.add(c);out.push(c);}}return out;}
export function picker(items,rng){const sums=[];let total=0;for(const i of items){total+=i.weight;sums.push(total);}if(!total)throw Error('범위가 비어 있습니다.');return()=>{const x=rng()*total;let lo=0,hi=items.length-1;while(lo<hi){const m=(lo+hi)>>1;if(sums[m]>x)hi=m;else lo=m+1;}return lo;};}
