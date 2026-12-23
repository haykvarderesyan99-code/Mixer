export class AuthController {
    constructor(authService) {
        this.authService = authService;

        this.getUser = this.getUser.bind(this);
    }

    async getUser(req, res) {
        const user = await this.authService.findUser({ id: req.user.id });
        return res.status(200).send({ user });
    }
}
