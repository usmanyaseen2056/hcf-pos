/**
 * Which shop PC this browser is ("PC-2"). Asked once per browser and remembered here.
 * It is only a label for the screen and the activity log — never used for security.
 */
const KEY = 'hcf.workstation';

export interface WorkstationChoice {
  id: string;
  name: string;
}

export function savedWorkstation(): WorkstationChoice | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as WorkstationChoice) : null;
  } catch {
    return null;
  }
}

export function saveWorkstation(choice: WorkstationChoice | null): void {
  if (choice) localStorage.setItem(KEY, JSON.stringify(choice));
  else localStorage.removeItem(KEY);
}
