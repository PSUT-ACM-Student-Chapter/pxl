import { asc } from "drizzle-orm";
import { admins, db } from "@/db";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { Window } from "@/components/Window";
import { getPolicySnapshot, requireCapability, rolesForAdmins } from "@/lib/policy";
import { removeAdmin } from "../../actions";
import { updateAdminRolesAction } from "../../policy-actions";
import { InviteAdminForm } from "./InviteAdminForm";

export default async function AdminsPage() {
  const { admin: me } = await requireCapability("admins.manage");
  const [list, snapshot] = await Promise.all([
    db.select().from(admins).orderBy(asc(admins.createdAt)),
    getPolicySnapshot(),
  ]);
  const assignedMap = await rolesForAdmins(list.map((a) => a.id));
  const now = new Date();

  return (
    <div className="space-y-6">
      <h1 className="font-pixel text-base text-navy">Committee admins</h1>
      <Window title={`ADMINS.DB (${list.filter((a) => a.active).length})`} bodyClassName="overflow-x-auto">
        <table className="w-full min-w-[680px] text-sm">
          <thead className="bg-sky font-pixel text-[9px] uppercase">
            <tr>
              <th className="p-3 text-left">Name</th>
              <th className="p-3 text-left">Email</th>
              <th className="p-3 text-left">Roles</th>
              <th className="p-3">Status</th>
              <th className="p-3" />
            </tr>
          </thead>
          <tbody>
            {list.map((a) => {
              const status = !a.active ? "REMOVED" : a.passwordHash ? "ACTIVE" : a.inviteExpiresAt && a.inviteExpiresAt > now ? "INVITE SENT" : "NO ACCESS";
              const currentSlugs = new Set(assignedMap.get(a.id) ?? []);
              return (
                <tr key={a.id} className={`border-t-2 border-ink/20 ${a.active ? "" : "text-ink/40"}`}>
                  <td className="p-3 font-semibold">{a.name}{a.id === me.id && <span className="ml-2 text-xs text-acm-dark">(you)</span>}</td>
                  <td className="p-3">{a.email}</td>
                  <td className="p-3">
                    {a.active ? (
                      <form action={updateAdminRolesAction} className="flex flex-wrap items-center gap-1.5">
                        <input type="hidden" name="adminId" value={a.id} />
                        {snapshot.roles.map((r) => {
                          const checked = currentSlugs.has(r.slug);
                          const lockedSelf = a.id === me.id && r.isSuper && checked;
                          return (
                            <label
                              key={r.slug}
                              className={`inline-flex cursor-pointer items-center gap-1 border border-ink px-1.5 py-0.5 text-[11px] ${checked ? r.color : "bg-surface text-ink"}`}
                            >
                              <input
                                type="checkbox"
                                name="roles"
                                value={r.slug}
                                defaultChecked={checked}
                                disabled={lockedSelf}
                                className="accent-navy"
                              />
                              {lockedSelf && <input type="hidden" name="roles" value={r.slug} />}
                              {r.name}
                            </label>
                          );
                        })}
                        <button className="btn btn-ghost !px-2 !py-0.5 !text-[8px]">SAVE</button>
                      </form>
                    ) : (
                      <span className="text-xs text-ink/50">—</span>
                    )}
                  </td>
                  <td className="p-3 text-center font-pixel text-[9px]">{status}</td>
                  <td className="p-3 text-right">
                    {a.active && a.id !== me.id && (
                      <form action={removeAdmin}>
                        <input type="hidden" name="id" value={a.id} />
                        <ConfirmSubmit
                          className="btn btn-danger !px-2 !py-1 !text-[8px]"
                          label="✕ REMOVE"
                          title="REMOVE_ADMIN.EXE"
                          message={<>Remove <strong>{a.name}</strong> as an admin? They&apos;re logged out immediately.</>}
                          confirmLabel="REMOVE"
                        />
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Window>
      <Window title="INVITE_ADMIN.EXE" className="max-w-md">
        <InviteAdminForm />
      </Window>
    </div>
  );
}
