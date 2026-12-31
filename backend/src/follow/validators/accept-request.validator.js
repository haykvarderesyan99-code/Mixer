/**
 * Pure validator for PATCH /follow/requests/accept/:id.
 *
 * It only checks existence and ownership; the controller performs the state
 * change. Mutating here would make the controller's own "already accepted"
 * check fire on every request and reject a valid accept with 400.
 */
export default async function acceptRequestValidator(service, req, res, next) {
    const { id } = req.params;
    const found = await service.getRequestById(id);

    if (!found) {
        return res.status(404).send({ message: "Not found" });
    }

    // Verify the request is for the current user
    if (found.to !== req.user.id) {
        return res.status(403).send({ message: "Forbidden" });
    }

    return next();
}
