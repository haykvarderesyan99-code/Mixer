export default function (sequelize, DataTypes) {
    const Notification = sequelize.define(
        "Notification",
        {
            id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
            // Recipient (legacy numeric user id; resolved server-side).
            userId: { type: DataTypes.INTEGER, allowNull: false },
            // Actor who triggered the event (may be null for system events).
            actorId: { type: DataTypes.INTEGER, allowNull: true },
            type: {
                type: DataTypes.STRING,
                allowNull: false,
                validate: { isIn: [["like", "comment", "reply", "follow", "follow_request", "follow_accepted", "mention", "message", "call", "system"]] },
            },
            entityType: { type: DataTypes.STRING, allowNull: true },
            entityId: { type: DataTypes.STRING, allowNull: true },
            text: { type: DataTypes.STRING(500), allowNull: true },
            readAt: { type: DataTypes.DATE, allowNull: true },
        },
        {
            indexes: [
                { name: "notifications_user_created_idx", fields: ["userId", "createdAt"] },
                { name: "notifications_user_read_idx", fields: ["userId", "readAt"] },
            ],
        },
    );
    Notification.associate = (models) => {
        Notification.belongsTo(models.User, { foreignKey: "userId", as: "recipient", onDelete: "CASCADE" });
        Notification.belongsTo(models.User, { foreignKey: "actorId", as: "actor", onDelete: "SET NULL" });
    };
    return Notification;
}
