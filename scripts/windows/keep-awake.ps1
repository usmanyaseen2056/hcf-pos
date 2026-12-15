# This file is intentionally not a Windows power-plan change.
# SetThreadExecutionState asks Windows to keep the PC awake while this process is running.
$signature = @'
[DllImport("kernel32.dll")]
public static extern uint SetThreadExecutionState(uint esFlags);
'@
Add-Type -Name HcfWake -Namespace Win32 -MemberDefinition $signature
while ($true) {
  [Win32.HcfWake]::SetThreadExecutionState([uint32]0x80000003) | Out-Null
  Start-Sleep -Seconds 240
}
