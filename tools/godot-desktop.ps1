# Invoked only by godot-capture.mjs in a disposable PowerShell process.
param([switch]$CompileOnly)
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.ComponentModel;
public static class StudioCapture {
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
 struct Startup {public int cb; public string reserved,desktop,title; public int x,y,w,h,xc,yc,fill,flags; public short show,n; public IntPtr rv,si,so,se;}
 [StructLayout(LayoutKind.Sequential)]
 struct Info {public IntPtr process,thread; public uint pid,tid;}
 [DllImport("user32",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateDesktopW(string name,IntPtr device,IntPtr mode,int flags,int access,IntPtr sa);
 [DllImport("user32")] static extern bool CloseDesktop(IntPtr d);
 delegate bool DesktopCallback(IntPtr window,IntPtr param);
 [DllImport("user32")] static extern bool EnumDesktopWindows(IntPtr desk, DesktopCallback callback, IntPtr param);
 [DllImport("user32")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr w,out uint pid);

 [DllImport("kernel32",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcessW(string exe,StringBuilder args,IntPtr ps,IntPtr ts,bool inherit,uint flags,IntPtr env,string cwd,ref Startup startup,out Info info);
 [DllImport("kernel32")] static extern uint WaitForSingleObject(IntPtr h,uint ms);
 [DllImport("kernel32")] static extern bool GetExitCodeProcess(IntPtr h,out uint code);
 [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);
 [DllImport("kernel32")] static extern bool TerminateProcess(IntPtr h,uint code);
 public static int Capture(string exe,string project,string log,string size,string movie) {
    string name="StudioTest"+Guid.NewGuid().ToString("N");
    var d=CreateDesktopW(name,IntPtr.Zero,IntPtr.Zero,0,0xc7,IntPtr.Zero);
    if(d==IntPtr.Zero)throw new Win32Exception();
    try {
       var si=new Startup{cb=Marshal.SizeOf(typeof(Startup)),desktop=name,flags=1,show=0};
       var cmd=new StringBuilder("\""+exe+"\" --path \""+project+"\" --audio-driver Dummy --windowed --resolution "+size+" --max-fps 30 --disable-vsync --log-file \""+log+"\"");
       if(String.IsNullOrEmpty(movie))cmd.Append(" --quit-after 300 -- --playtest");
       else cmd.Append(" --rendering-driver opengl3 --write-movie \""+movie+"\" --fixed-fps 10 --quit-after 10");
       Info pi;
       if(!CreateProcessW(exe,cmd,IntPtr.Zero,IntPtr.Zero,false,0x08004000,IntPtr.Zero,project,ref si,out pi))throw new Win32Exception();
       try {
          var watch=System.Diagnostics.Stopwatch.StartNew();
          bool matched=false;
          int samples=0;
          while(WaitForSingleObject(pi.process,20)==258){
             if(watch.ElapsedMilliseconds>90000)throw new TimeoutException("Isolated playtest took over 90 s");
             if(!matched)EnumDesktopWindows(d,(hwnd,param)=>{
                uint windowOwner;
                if(GetWindowThreadProcessId(hwnd,out windowOwner)!=0 && windowOwner==pi.pid)matched=true;
                return !matched;
             },IntPtr.Zero);
             uint owner;
             if(GetWindowThreadProcessId(GetForegroundWindow(),out owner)!=0 && owner==pi.pid)throw new Exception("Unexpected foreground activation");
             samples++;
          }
          uint exit;
          if(!GetExitCodeProcess(pi.process,out exit)||exit!=0||!matched||samples==0)throw new Exception("Godot exit="+exit+" confirmed="+matched);
          return samples;
       } finally {
          if(WaitForSingleObject(pi.process,0)==258)TerminateProcess(pi.process,1);
          CloseHandle(pi.thread);CloseHandle(pi.process);
       }
    } finally { CloseDesktop(d); }
 }
}
"@
if ($CompileOnly) { return }
if (!$env:HFGS_CAPTURE_DIR) { throw 'Missing capture directory' }
$exe=(Get-Command $env:HFGS_CAPTURE_BIN -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$project=$env:HFGS_CAPTURE_PROJECT
$size=$env:HFGS_CAPTURE_SIZE
if ($size -notmatch '^\d+x\d+$' -or $exe -notmatch '(?i)godot[^\\]*\.exe$') { throw 'Expected Godot executable and resolution' }
$log=Join-Path $env:HFGS_CAPTURE_DIR 'engine.log'
$movie=if ($env:HFGS_CAPTURE_MODE -eq 'boot') { Join-Path $env:HFGS_CAPTURE_DIR 'boot.png' } else { '' }
$samples=[StudioCapture]::Capture($exe,$project,$log,$size,$movie)
@{desktop_verified=$true;foreground_hits=0;samples=$samples} | ConvertTo-Json -Compress
