export const limit=10;
export function addItem(quantity){
 return quantity>=limit?{quantity,warning:'가방이 가득 찼습니다'}:{quantity:quantity+1,warning:''};
}
