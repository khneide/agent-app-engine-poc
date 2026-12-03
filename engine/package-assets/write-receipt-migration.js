migrate(app => {
    const receipts = new Collection({
        type: "base",
        name: "app_engine_write_receipts",
        listRule: null,
        viewRule: null,
        createRule: null,
        updateRule: null,
        deleteRule: null,
        fields: [
            { type: "text", name: "request_key", required: true, max: 64 },
            { type: "text", name: "input_identity", required: true, max: 64 },
            { type: "json", name: "result", maxSize: 4 * 1024 * 1024 },
        ],
        indexes: ["CREATE UNIQUE INDEX idx_app_engine_write_receipts_key ON app_engine_write_receipts (request_key)"],
    });
    app.save(receipts);
}, app => app.delete(app.findCollectionByNameOrId("app_engine_write_receipts")));
