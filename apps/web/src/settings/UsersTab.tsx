import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, type QueryKey } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api } from '../api/client';
import { usePublicSettings, type Me, type PermissionCode } from '../api/session';
import { formatDateTime } from '../time';
import { ListTable } from '../components/ListTable';
import { FormField, Status, useSave } from './common';

interface UserRow {
  id: string;
  fullName: string;
  username: string;
  email: string | null;
  role: 'Owner' | 'Manager' | 'Cashier';
  isActive: boolean;
  locked: boolean;
  mustChangePassword: boolean;
  hasPin: boolean;
  discountLimitPct: string;
  canAccessRemote: boolean;
  lastLoginAt: string | null;
  lastWorkstation: string | null;
  permissions: PermissionCode[];
}

const USERS: readonly string[] = ['settings', 'users'];
/**
 * Everything that shows users: this table (and the Activity log's user filter), the sign-in tiles,
 * and "who am I" — the top bar and menu change at once when the Owner edits their own user.
 */
export const USER_LISTS: QueryKey[] = [USERS, ['auth', 'users'], ['me']];

const percent = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'A number like 10')
  .refine((v) => Number(v) <= 100, 'At most 100');

const newUserSchema = z.object({
  fullName: z.string().trim().min(1, 'Required'),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]{2,40}$/, '2–40 letters or digits, no spaces'),
  role: z.enum(['Cashier', 'Manager', 'Owner']),
  temporaryPassword: z.string().min(8, 'At least 8 characters'),
  pin: z
    .string()
    .trim()
    .refine((v) => v === '' || /^\d{4,6}$/.test(v), '4 to 6 digits')
    .transform((v) => (v ? v : undefined)),
  discountLimitPct: percent,
  canAccessRemote: z.boolean(),
});
type NewUserInput = z.input<typeof newUserSchema>;
type NewUserOutput = z.output<typeof newUserSchema>;

export function UsersTab({ me }: { me: Me }) {
  const users = useQuery({ queryKey: USERS, queryFn: () => api<UserRow[]>('/users') });
  const timeZone = usePublicSettings().data?.timeZone;
  const [open, setOpen] = useState<string | null>(null);

  return (
    <div className="stack-lg">
      <section className="card">
        <h2 className="card__title">Users</h2>
        <ListTable
          label="Users"
          count={users.data?.length}
          noun="user"
          head={
            <>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Last sign-in</th>
                <th>Status</th>
                <th />
              </tr>
            </>
          }
        >
          {users.data?.map((u) => (
            <tr key={u.id}>
              <td>
                <span className="strong">{u.fullName}</span>
                <span className="muted small block">{u.username}</span>
              </td>
              <td>{u.role}</td>
              <td>
                {u.lastLoginAt ? formatDateTime(new Date(u.lastLoginAt), timeZone) : 'Never'}
                {u.lastWorkstation ? ` · ${u.lastWorkstation}` : ''}
              </td>
              <td>
                <span
                  className={`pill ${!u.isActive ? 'pill--muted' : u.locked ? 'pill--danger' : 'pill--ok'}`}
                >
                  {!u.isActive ? 'Inactive' : u.locked ? 'Locked' : 'Active'}
                </span>
                {u.mustChangePassword && (
                  <span className="muted small block">Must change password</span>
                )}
              </td>
              <td>
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => setOpen(open === u.id ? null : u.id)}
                >
                  {open === u.id ? 'Close' : 'Edit'}
                </button>
              </td>
            </tr>
          ))}
        </ListTable>
        <p className="muted small">
          Users are never deleted — they are made inactive so their past sales stay in the records.
        </p>
      </section>
      {users.data
        ?.filter((u) => u.id === open)
        .map((u) => (
          <EditUser key={u.id} user={u} me={me} />
        ))}
      <AddUser />
    </div>
  );
}

function AddUser() {
  const form = useForm<NewUserInput, unknown, NewUserOutput>({
    resolver: zodResolver(newUserSchema),
    defaultValues: { role: 'Cashier', discountLimitPct: '10', canAccessRemote: false, pin: '' },
  });
  const create = useSave(
    (input: NewUserOutput) => api('/users', { method: 'POST', body: input }),
    USER_LISTS,
  );
  const e = form.formState.errors;
  return (
    <section className="card" aria-label="Add user">
      <h2 className="card__title">Add user</h2>
      <form
        className="form-grid"
        onSubmit={(event) =>
          void form.handleSubmit((v) => create.mutate(v, { onSuccess: () => form.reset() }))(event)
        }
      >
        <FormField label="Full name" htmlFor="u-name" error={e.fullName}>
          <input id="u-name" className="input" {...form.register('fullName')} />
        </FormField>
        <FormField label="User name (for signing in)" htmlFor="u-username" error={e.username}>
          <input
            id="u-username"
            className="input"
            autoComplete="off"
            {...form.register('username')}
          />
        </FormField>
        <FormField label="Role" htmlFor="u-role">
          <select id="u-role" className="input" {...form.register('role')}>
            <option value="Cashier">Cashier</option>
            <option value="Manager">Manager</option>
            <option value="Owner">Owner</option>
          </select>
        </FormField>
        <FormField
          label="Temporary password"
          htmlFor="u-pw"
          error={e.temporaryPassword}
          hint="They choose their own at first sign-in."
        >
          <input
            id="u-pw"
            className="input"
            type="password"
            autoComplete="new-password"
            {...form.register('temporaryPassword')}
          />
        </FormField>
        <FormField
          label="Approval PIN (managers)"
          htmlFor="u-pin"
          error={e.pin}
          hint="Only for people who can approve."
        >
          <input
            id="u-pin"
            className="input"
            inputMode="numeric"
            type="password"
            autoComplete="off"
            {...form.register('pin')}
          />
        </FormField>
        <FormField label="Discount limit (%)" htmlFor="u-limit" error={e.discountLimitPct}>
          <input
            id="u-limit"
            className="input"
            inputMode="decimal"
            {...form.register('discountLimitPct')}
          />
        </FormField>
        <label className="checkbox form-grid__full">
          <input type="checkbox" {...form.register('canAccessRemote')} /> May see reports from home
          (remote access)
        </label>
        <div className="form-grid__full stack">
          <Status mutation={create} />
          <button type="submit" className="btn btn--primary" disabled={create.isPending}>
            Create user
          </button>
        </div>
      </form>
    </section>
  );
}

const editSchema = z.object({
  fullName: z.string().trim().min(1, 'Required'),
  role: z.enum(['Cashier', 'Manager', 'Owner']),
  discountLimitPct: percent,
  canAccessRemote: z.boolean(),
});
type EditInput = z.infer<typeof editSchema>;

function EditUser({ user, me }: { user: UserRow; me: Me }) {
  const form = useForm<EditInput>({
    resolver: zodResolver(editSchema),
    defaultValues: {
      fullName: user.fullName,
      role: user.role,
      discountLimitPct: String(Number(user.discountLimitPct)),
      canAccessRemote: user.canAccessRemote,
    },
  });
  const save = useSave(
    (input: EditInput) => api(`/users/${user.id}`, { method: 'PATCH', body: input }),
    USER_LISTS,
  );
  const action = useSave(
    ({ path, body }: { path: string; body?: unknown }) =>
      api(`/users/${user.id}/${path}`, { method: 'POST', body: body ?? {} }),
    USER_LISTS,
  );
  const [tempPassword, setTempPassword] = useState('');
  const [pin, setPin] = useState('');
  const e = form.formState.errors;

  return (
    <section className="card" aria-label={`Edit ${user.fullName}`}>
      <h2 className="card__title">{user.fullName}</h2>
      <form
        className="form-grid"
        onSubmit={(event) => void form.handleSubmit((v) => save.mutate(v))(event)}
      >
        <FormField label="Full name" htmlFor="e-name" error={e.fullName}>
          <input id="e-name" className="input" {...form.register('fullName')} />
        </FormField>
        <FormField label="Role" htmlFor="e-role">
          <select id="e-role" className="input" {...form.register('role')}>
            <option value="Cashier">Cashier</option>
            <option value="Manager">Manager</option>
            <option value="Owner">Owner</option>
          </select>
        </FormField>
        <FormField label="Discount limit (%)" htmlFor="e-limit" error={e.discountLimitPct}>
          <input
            id="e-limit"
            className="input"
            inputMode="decimal"
            {...form.register('discountLimitPct')}
          />
        </FormField>
        <label className="checkbox">
          <input type="checkbox" {...form.register('canAccessRemote')} /> May see reports from home
        </label>
        <div className="form-grid__full stack">
          <Status mutation={save} />
          <button type="submit" className="btn btn--primary" disabled={save.isPending}>
            Save changes
          </button>
        </div>
      </form>

      <hr className="divider" />
      <div className="form-grid">
        <div className="field">
          <label htmlFor="e-temp">Reset password (temporary)</label>
          <div className="row">
            <input
              id="e-temp"
              className="input"
              type="password"
              autoComplete="new-password"
              value={tempPassword}
              onChange={(ev) => setTempPassword(ev.target.value)}
            />
            <button
              type="button"
              className="btn"
              disabled={tempPassword.length < 8}
              onClick={() =>
                action.mutate(
                  { path: 'reset-password', body: { temporaryPassword: tempPassword } },
                  { onSuccess: () => setTempPassword('') },
                )
              }
            >
              Reset
            </button>
          </div>
          <span className="muted small">
            Signs them out everywhere; they choose a new password at next sign-in.
          </span>
        </div>
        <div className="field">
          <label htmlFor="e-pin">Approval PIN (4–6 digits){user.hasPin ? ' — set' : ''}</label>
          <div className="row">
            <input
              id="e-pin"
              className="input"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={pin}
              onChange={(ev) => setPin(ev.target.value)}
            />
            <button
              type="button"
              className="btn"
              disabled={!/^\d{4,6}$/.test(pin)}
              onClick={() =>
                action.mutate({ path: 'pin', body: { pin } }, { onSuccess: () => setPin('') })
              }
            >
              Set PIN
            </button>
          </div>
        </div>
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        {user.locked && (
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => action.mutate({ path: 'unlock' })}
          >
            Unlock account
          </button>
        )}
        {user.isActive ? (
          <button
            type="button"
            className="btn btn--danger"
            disabled={user.id === me.user.id}
            onClick={() => action.mutate({ path: 'deactivate' })}
          >
            Make inactive
          </button>
        ) : (
          <button type="button" className="btn" onClick={() => action.mutate({ path: 'activate' })}>
            Make active again
          </button>
        )}
      </div>
      <Status mutation={action} />

      <hr className="divider" />
      <PermissionsEditor user={user} me={me} />
    </section>
  );
}

function PermissionsEditor({ user, me }: { user: UserRow; me: Me }) {
  const [ticked, setTicked] = useState<Set<PermissionCode>>(() => new Set(user.permissions));
  const save = useSave(
    (overrides: Record<string, boolean>) =>
      api(`/users/${user.id}/permissions`, { method: 'PUT', body: { overrides } }),
    USER_LISTS,
  );
  const codes = Object.keys(me.allPermissions) as PermissionCode[];
  const changes = Object.fromEntries(
    codes
      .filter((c) => ticked.has(c) !== user.permissions.includes(c))
      .map((c) => [c, ticked.has(c)]),
  );
  return (
    <div className="stack">
      <h3 className="subhead">What {user.fullName} can do</h3>
      <div className="checks">
        {codes.map((code) => (
          <label key={code} className="checkbox">
            <input
              type="checkbox"
              checked={ticked.has(code)}
              disabled={user.role === 'Owner' && code === 'SETTINGS_MANAGE'}
              onChange={(ev) => {
                const next = new Set(ticked);
                if (ev.target.checked) next.add(code);
                else next.delete(code);
                setTicked(next);
              }}
            />
            {me.allPermissions[code]}
          </label>
        ))}
      </div>
      <Status mutation={save} />
      <div className="row">
        <button
          type="button"
          className="btn btn--primary"
          disabled={Object.keys(changes).length === 0 || save.isPending}
          onClick={() => save.mutate(changes)}
        >
          Save permissions
        </button>
      </div>
    </div>
  );
}
