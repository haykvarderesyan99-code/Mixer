export default function (sequelize, DataTypes) {
    const LessonProgress = sequelize.define(
        "LessonProgress",
        {
            id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
            userId: { type: DataTypes.INTEGER, allowNull: false },
            lessonId: { type: DataTypes.STRING, allowNull: false },
            progress: { type: DataTypes.INTEGER, defaultValue: 0 },
            completed: { type: DataTypes.BOOLEAN, defaultValue: false },
            completedAt: { type: DataTypes.DATE, allowNull: true },
        },
        {
            indexes: [
                { name: "lesson_progress_user_lesson_unique", unique: true, fields: ["userId", "lessonId"] },
                { name: "lesson_progress_user_idx", fields: ["userId"] },
            ],
        },
    );
    LessonProgress.associate = (models) => {
        LessonProgress.belongsTo(models.User, {
            foreignKey: "userId",
            as: "user",
            onDelete: "CASCADE",
            onUpdate: "CASCADE",
        });
    };
    return LessonProgress;
}
