import deletePostValidator from "./delete-post.validator.js";

// Editing and deleting share the same ownership rule: the post must exist (404)
// and belong to the authenticated linked user (403).
export default async function updatePostValidator(service, req, res, next) {
    return deletePostValidator(service, req, res, next);
}
