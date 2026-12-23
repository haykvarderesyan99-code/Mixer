export default function (sequelize, DataTypes) {
    const Block = sequelize.define(
        "Block",
        {
            id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
            blockerId: { type: DataTypes.INTEGER, allowNull: false },
            blockedId: { type: DataTypes.INTEGER, allowNull: false },
        },
        {
            indexes: [
                { name: "blocks_blocker_blocked_unique", unique: true, fields: ["blockerId", "blockedId"] },
                { name: "blocks_blocked_idx", fields: ["blockedId"] },
            ],
        },
    );
    Block.associate = (models) => {
        Block.belongsTo(models.User, { foreignKey: "blockerId", as: "blocker", onDelete: "CASCADE", onUpdate: "CASCADE" });
        Block.belongsTo(models.User, { foreignKey: "blockedId", as: "blocked", onDelete: "CASCADE", onUpdate: "CASCADE" });
    };
    return Block;
}
