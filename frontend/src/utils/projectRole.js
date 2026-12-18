// Role hierarchy mirroring the backend (api/app/api/deps.py ROLE_ORDER):
// annotator < reviewer < admin. The backend accepts any role at or above
// the required minimum, so reviewers inherit annotator access.
const ROLE_RANK = {
    annotator: 1,
    reviewer: 2,
    admin: 3,
};

export function roleRank(role) {
    if (!role) return 0;
    return ROLE_RANK[role] ?? 0;
}

export function resolveProjectRole(me, projectId) {
    if (!me) {
        return null;
    }
    if (me.global_role === "admin") {
        return "admin";
    }
    const membership = me.memberships?.find(
        (item) => String(item.project_id) === String(projectId)
    );
    return membership?.role ?? null;
}

export function canSeeAnnotate(role) {
    // Backend min_role=annotator: annotators, reviewers, and admins.
    return roleRank(role) >= ROLE_RANK.annotator;
}

export function canSeeReview(role) {
    // Backend min_role=reviewer: reviewers and admins.
    return roleRank(role) >= ROLE_RANK.reviewer;
}

export function canCreateExport(role) {
    // Backend min_role=reviewer for export creation
    return roleRank(role) >= ROLE_RANK.reviewer;
}
