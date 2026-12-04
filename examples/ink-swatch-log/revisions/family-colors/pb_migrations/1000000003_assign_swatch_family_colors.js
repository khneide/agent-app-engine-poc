/// <reference path="../pb_data/types.d.ts" />

migrate(app => {
    const collection = new Collection({
        type: "base",
        name: "swatch_family_colors",
        fields: [
            { name: "family_key", type: "text", required: true },
            { name: "color", type: "text", required: true },
        ],
        indexes: [
            "CREATE UNIQUE INDEX idx_swatch_family_key ON swatch_family_colors (family_key)",
            "CREATE UNIQUE INDEX idx_swatch_family_color ON swatch_family_colors (color)",
        ],
    });
    app.save(collection);

    const { assignFamilyColors } = require(__hooks + "/family-colors-v1.js");
    const earlierFamilies = app.findAllRecords("swatches").map(record => (
        record.getString("color_family").trim().toLowerCase()
    ));
    assignFamilyColors(app, earlierFamilies.sort());
}, app => {
    app.delete(app.findCollectionByNameOrId("swatch_family_colors"));
});
