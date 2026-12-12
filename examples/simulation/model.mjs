export function simulate({amount,capacity}){
 const stored=Math.min(amount,capacity);
 return {stored,overflow:amount-stored};
}
