/**
 * AI conversation models (Phase 3 · AI conversations).
 *
 * Mirrors supabase/migrations/0004_ai_conversations.sql for the transitional
 * SQLite domain. Conversations belong to a user (Supabase UUID); ownership is
 * enforced server-side on every access.
 *
 * Export shape: this module is consumed BOTH as a default factory returning
 * `{ AIConversation, AIConversationMessage }` and as named factories
 * `AIConversation(sequelize, DataTypes)` / `AIConversationMessage(sequelize, DataTypes)`
 * (see config/database/index.js).
 */
export function AIConversationModel(sequelize, DataTypes) {
    return sequelize.define(
        "AIConversation",
        {
            id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
            // Canonical Supabase UUID of the owner.
            userId: { type: DataTypes.STRING(36), allowNull: false },
            title: { type: DataTypes.STRING(120), allowNull: true },
            mode: {
                type: DataTypes.STRING,
                allowNull: false,
                defaultValue: "chat",
                validate: { isIn: [["chat", "caption", "rewrite", "summarize"]] },
            },
            model: { type: DataTypes.STRING(120), allowNull: true },
            provider: { type: DataTypes.STRING(60), allowNull: true },
        },
        {
            indexes: [
                { name: "ai_conversations_user_created_idx", fields: ["userId", "createdAt"] },
            ],
        },
    );
}

export function AIConversationMessageModel(sequelize, DataTypes) {
    return sequelize.define(
        "AIConversationMessage",
        {
            id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
            conversationId: { type: DataTypes.INTEGER, allowNull: false },
            role: {
                type: DataTypes.STRING,
                allowNull: false,
                validate: { isIn: [["user", "assistant", "system"]] },
            },
            content: { type: DataTypes.TEXT, allowNull: false },
            tokenCount: { type: DataTypes.INTEGER, allowNull: true },
        },
        {
            indexes: [
                { name: "ai_messages_conversation_created_idx", fields: ["conversationId", "createdAt"] },
            ],
        },
    );
}

/**
 * Default factory — returns both defined models with their associations wired,
 * matching the shape expected by tests that import the default export.
 */
export default function (sequelize, DataTypes) {
    const AIConversation = AIConversationModel(sequelize, DataTypes);
    const AIConversationMessage = AIConversationMessageModel(sequelize, DataTypes);

    AIConversation.associate = (models) => {
        AIConversation.hasMany(models.AIConversationMessage, {
            foreignKey: "conversationId",
            as: "messages",
            onDelete: "CASCADE",
        });
    };
    AIConversationMessage.associate = (models) => {
        AIConversationMessage.belongsTo(models.AIConversation, {
            foreignKey: "conversationId",
            as: "conversation",
            onDelete: "CASCADE",
        });
    };
    AIConversation.Message = AIConversationMessage;
    return { AIConversation, AIConversationMessage };
}

// Named factory aliases used by config/database/index.js. Associations for the
// named path are attached in the default factory above; index.js calls
// associate() on the returned instances if present, so we expose them here too.
export const AIConversation = (sequelize, DataTypes) => {
    const m = AIConversationModel(sequelize, DataTypes);
    if (!m.associate) {
        m.associate = (models) => {
            m.hasMany(models.AIConversationMessage, {
                foreignKey: "conversationId",
                as: "messages",
                onDelete: "CASCADE",
            });
        };
    }
    return m;
};
export const AIConversationMessage = (sequelize, DataTypes) => {
    const m = AIConversationMessageModel(sequelize, DataTypes);
    if (!m.associate) {
        m.associate = (models) => {
            m.belongsTo(models.AIConversation, {
                foreignKey: "conversationId",
                as: "conversation",
                onDelete: "CASCADE",
            });
        };
    }
    return m;
};
