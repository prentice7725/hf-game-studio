// Optional: install Electron in game/ and run npm run desktop after building.
const {app,BrowserWindow}=require('electron');
const path=require('node:path');
function open(){
 const win=new BrowserWindow({width:1280,height:800,webPreferences:{
  sandbox:true,contextIsolation:true,nodeIntegration:false
 }});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 win.webContents.on('will-navigate',event=>event.preventDefault());
 win.loadFile(path.join(__dirname,'dist','index.html')).catch(error=>{
  console.error(error);
  app.exit(1);
 });
}
app.whenReady().then(()=>{
 open();
 app.on('activate',()=>{if(!BrowserWindow.getAllWindows().length)open();});
});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});
