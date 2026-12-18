import { useCallback, useEffect, useState } from "react";
import { listProjectMembers, searchUsers, upsertProjectMember } from "../api";
import { getErrorMessage } from "../utils/error";
import { Avatar } from "./ui/Avatar";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";

export function ProjectTeamPanel({ projectId, canManage }) {
    const [members, setMembers] = useState([]);
    const [lookup, setLookup] = useState("");
    const [role, setRole] = useState("annotator");
    const [matches, setMatches] = useState([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [status, setStatus] = useState(null);

    const loadMembers = useCallback(async () => {
        setLoading(true);
        try {
            setMembers(await listProjectMembers(projectId));
            setStatus(null);
        } catch (error) {
            setStatus(getErrorMessage(error, "Failed to load project members"));
        } finally {
            setLoading(false);
        }
    }, [projectId]);

    useEffect(() => {
        loadMembers().catch(() => undefined);
    }, [loadMembers]);
    useEffect(() => {
        if (!canManage || lookup.trim().length < 2) {
            setMatches([]);
            return undefined;
        }
        let cancelled = false;
        const timeout = setTimeout(
            () =>
                searchUsers(lookup, projectId)
                    .then((rows) => {
                        if (!cancelled) setMatches(rows);
                    })
                    .catch(() => {
                        if (!cancelled) setMatches([]);
                    }),
            220
        );
        return () => {
            cancelled = true;
            clearTimeout(timeout);
        };
    }, [canManage, lookup, projectId]);

    async function handleInvite(event) {
        event.preventDefault();
        const email = lookup.trim();
        if (!email) return setStatus("Enter an email address to add a collaborator");
        setSaving(true);
        try {
            await upsertProjectMember(projectId, { email, role });
            setLookup("");
            setMatches([]);
            setStatus("Collaborator access updated");
            await loadMembers();
        } catch (error) {
            setStatus(getErrorMessage(error, "Failed to update collaborator access"));
        } finally {
            setSaving(false);
        }
    }

    return (
        <div className="space-y-6 p-5">
            <div className="flex items-start justify-between gap-4">
                <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.12em] text-primary">
                        Access control
                    </p>
                    <p className="mt-1 text-sm text-secondary">
                        Manage who can work in this project.
                    </p>
                </div>
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => loadMembers()}
                    disabled={loading}
                    aria-label="Refresh team members"
                >
                    <span
                        className={`material-symbols-outlined text-[19px] ${loading ? "animate-spin" : ""}`}
                        aria-hidden="true"
                    >
                        refresh
                    </span>
                </Button>
            </div>
            <div className="space-y-2">
                {members.map((member) => (
                    <div
                        key={member.id}
                        className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-3 shadow-xs"
                    >
                        <Avatar name={member.full_name || member.email} />
                        <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-ink">
                                {member.full_name || member.email}
                            </p>
                            <p className="truncate text-xs text-secondary">{member.email}</p>
                        </div>
                        <Badge variant={member.role === "admin" ? "success" : "secondary"}>
                            {member.role}
                        </Badge>
                    </div>
                ))}
                {loading && (
                    <div className="rounded-xl border border-dashed border-line-hover px-4 py-8 text-center text-xs text-secondary">
                        Loading members...
                    </div>
                )}
                {!loading && members.length === 0 && (
                    <div className="rounded-xl border border-dashed border-line-hover px-4 py-8 text-center text-xs text-secondary">
                        No collaborators assigned yet.
                    </div>
                )}
            </div>
            {canManage && (
                <form
                    onSubmit={handleInvite}
                    className="space-y-3 rounded-xl border border-primary-light bg-primary-subtle p-4"
                >
                    <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                        <span
                            className="material-symbols-outlined text-[18px] text-primary"
                            aria-hidden="true"
                        >
                            person_add
                        </span>
                        Invite collaborator
                    </div>
                    <div className="relative">
                        <span
                            className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-quiet"
                            aria-hidden="true"
                        >
                            search
                        </span>
                        <Input
                            value={lookup}
                            onChange={(event) => setLookup(event.target.value)}
                            placeholder="teammate@example.com"
                            className="pl-9"
                            aria-label="Collaborator email"
                        />
                    </div>
                    {matches.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                            {matches.map((user) => (
                                <button
                                    key={user.id}
                                    type="button"
                                    onClick={() => setLookup(user.email)}
                                    className="rounded-lg border border-line-hover bg-surface px-2.5 py-1.5 text-xs text-secondary hover:border-primary/45 hover:text-primary"
                                >
                                    {user.email}
                                </button>
                            ))}
                        </div>
                    )}
                    <div className="grid gap-2 sm:grid-cols-[1fr,120px]">
                        <select
                            value={role}
                            onChange={(event) => setRole(event.target.value)}
                            className="h-10 rounded-lg border border-line-hover bg-surface px-3 text-sm text-ink outline-none focus:border-primary focus:shadow-focus"
                        >
                            <option value="annotator">Annotator</option>
                            <option value="reviewer">Reviewer</option>
                            <option value="admin">Admin</option>
                        </select>
                        <Button type="submit" loading={saving} size="sm">
                            Grant access
                        </Button>
                    </div>
                </form>
            )}
            {status && (
                <p className="text-xs text-secondary" role="status">
                    {status}
                </p>
            )}
        </div>
    );
}
