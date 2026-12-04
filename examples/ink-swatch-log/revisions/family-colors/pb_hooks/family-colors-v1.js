/// <reference path="../pb_data/types.d.ts" />

const fixedColors = new Map(Object.entries({
    black: "#1c1c1e",
    blue: "#1e3a8a",
    "blue-black": "#232a4d",
    brown: "#6b4a32",
    green: "#2e6b46",
    grey: "#5a5a5e",
    gray: "#5a5a5e",
    orange: "#c05a1e",
    pink: "#b0507a",
    purple: "#5b3a72",
    red: "#9e2b25",
    teal: "#1f6b6b",
    yellow: "#a8801f",
}));

// Keep the first migration's allocation order and colors available for replay.
const palette = [
    "#621414", "#d7143b", "#8f360d", "#896214", "#605014", "#557c14",
    "#144814", "#227238", "#007456", "#07525b", "#00718b", "#2e6fd7",
    "#1448ca", "#1414cc", "#4855a3", "#6f6f96", "#5548fe", "#6214bd",
    "#9614d4", "#48147c", "#961489", "#ca14bd", "#b01462", "#894862",
];
const unassignedColor = "#3f3f46";
const collectionName = "swatch_family_colors";

function familyKey(family) {
    return family.trim().toLowerCase();
}

function startingSlot(key) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) {
        hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193) >>> 0;
    }
    return hash % palette.length;
}

function loadFamilyColors(app) {
    return new Map(app.findAllRecords(collectionName).map(record => [
        record.getString("family_key"), record.getString("color"),
    ]));
}

function familyColor(colors, family) {
    const key = familyKey(family);
    return fixedColors.get(key) ?? colors.get(key);
}

// Called with the migration or append transaction. An exhausted palette leaves
// the swatch writable and its family unassigned.
function assignFamilyColors(app, families) {
    const keys = new Set(families.map(familyKey).filter(key => !fixedColors.has(key)));
    if (keys.size === 0) return;

    const colors = loadFamilyColors(app);
    const free = new Set(palette);
    for (const color of colors.values()) free.delete(color);

    const collection = app.findCollectionByNameOrId(collectionName);
    for (const key of keys) {
        if (free.size === 0) return;
        if (colors.has(key)) continue;

        let slot = startingSlot(key);
        while (!free.has(palette[slot])) slot = (slot + 1) % palette.length;
        const color = palette[slot];
        const record = new Record(collection);
        record.set("family_key", key);
        record.set("color", color);
        app.save(record);
        free.delete(color);
    }
}

module.exports = { assignFamilyColors, familyColor, loadFamilyColors, unassignedColor };
