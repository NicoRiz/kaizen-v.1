export function projectAreaIds(project) {
  const additionalAreaIds = Array.isArray(project.additionalAreaIds)
    ? project.additionalAreaIds
    : [];
  return [...new Set([project.areaId, ...additionalAreaIds].filter(Boolean))];
}

export function orderedProjectActions(projectActions, projectId) {
  return projectActions
    .filter((action) => action.projectId === projectId)
    .sort((left, right) => (left.order || 0) - (right.order || 0));
}
