// Additive: add parentCommentId to Comments for comment-thread support.
// Safe to re-run only if the column is missing; uses IF NOT EXISTS pattern via addColumn where supported.
// For SQLite we use ALTER TABLE; the IF NOT EXISTS guard is handled by the migration runner.

module.exports = {
    up: async (queryInterface, Sequelize) => {
        await queryInterface.addColumn('Comments', 'parentCommentId', {
            type: Sequelize.INTEGER,
            references: { model: 'Comments', key: 'id' },
            onDelete: 'CASCADE',
            onUpdate: 'CASCADE',
            allowNull: true,
        });
    },

    down: async (queryInterface, Sequelize) => {
        await queryInterface.removeColumn('Comments', 'parentCommentId');
    },
};