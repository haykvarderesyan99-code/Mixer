export default function (sequelize, DataTypes) {
    const SavedPost = sequelize.define(
        "SavedPost",
        {
            id: {
                type: DataTypes.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            userId: {
                type: DataTypes.INTEGER,
                allowNull: false,
            },
            postId: {
                type: DataTypes.INTEGER,
                allowNull: false,
            },
        },
        {
            // One save per (user, post). Duplicate saves are rejected by the DB.
            indexes: [
                { name: "saved_posts_user_post_unique", unique: true, fields: ["userId", "postId"] },
                { name: "saved_posts_user_created_idx", fields: ["userId", "createdAt"] },
            ],
        },
    );
    SavedPost.associate = (models) => {
        SavedPost.belongsTo(models.User, {
            foreignKey: "userId",
            as: "savedBy",
            onDelete: "CASCADE",
            onUpdate: "CASCADE",
        });
        SavedPost.belongsTo(models.Post, {
            foreignKey: "postId",
            as: "post",
            onDelete: "CASCADE",
            onUpdate: "CASCADE",
        });
    };
    return SavedPost;
}
