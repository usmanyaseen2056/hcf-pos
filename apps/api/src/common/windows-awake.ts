import { spawn, type ChildProcess } from 'node:child_process';

let child: ChildProcess | null = null;

/**
 * Windows only: keep the running app PC awake without changing power plans or user settings.
 * SetThreadExecutionState is invoked through a hidden PowerShell process and stopped with the app.
 */
export function keepWindowsAwake(): void {
  if (process.platform !== 'win32') return;
  if (child) return;

  const type = [
    "Add-Type -Name HcfWake -Namespace Win32 -MemberDefinition '",
    '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags);',
    "'",
  ].join('');
  const loop =
    'while($true){[Win32.HcfWake]::SetThreadExecutionState([uint32]0x80000003)|Out-Null;Start-Sleep -Seconds 240}';
  child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', `${type};${loop}`],
    { windowsHide: true, stdio: 'ignore' },
  );
  const stop = () => child?.kill();
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  process.once('exit', stop);
}
