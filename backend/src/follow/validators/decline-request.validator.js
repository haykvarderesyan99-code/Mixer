/**
 * Pure validator for PATCH /follow/requests/decline/:id.
 *
 * It only checks existence and ownership; the controller performs the deletion.
 * Deleting here would make the controller's lookup return null and respond 404
 * to a valid decline.
 */
export default async function declineRequestValidator(service, req, res, next) {
    const { id } = req.params;
    const request = await service.getRequestById(id);

    if (!request) {
        return res.status(404).send({ message: "Not found" });
    }

    // Verify the request is for the current user
    if (request.to !== req.user.id) {
        return res.status(403).send({ message: "Forbidden" });
    }

    return next();
}
