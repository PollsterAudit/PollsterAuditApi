import fs from "node:fs";
import Ajv from "ajv";
import addFormats from "ajv-formats";

const directory = new URL("../schema/", import.meta.url);

// Strict mode finds typos within the schemas
const ajv = new Ajv({ strict: true, allowUnionTypes: true, allErrors: true });
addFormats(ajv);

export const schemaNames = fs.readdirSync(directory, { recursive: true })
    .filter(file => file.endsWith(".schema.json"))
    .map(file => file.replaceAll("\\", "/").replace(".schema.json", ""));

// The schemas refer to each other using relative paths, so they're added using their path
for (const name of schemaNames) {
    ajv.addSchema(JSON.parse(fs.readFileSync(new URL(name + ".schema.json", directory))), getKey(name));
}

function getKey(name) {
    const [path, definition] = name.split("#");
    return `file:///${path}.schema.json${definition ? `#${definition}` : ""}`;
}

/**
 * Checks the data against a schema
 *
 * @param name the path of the schema within `schema/`, without the extension - E.x. config/parties or
 * data/poll#/definitions/question
 * @return a list of errors, which is empty if the data is valid
 */
export function getSchemaErrors(name, data) {
    const validate = ajv.getSchema(getKey(name));
    return validate(data) ? [] : validate.errors.map(error =>
        `${error.instancePath || "/"} ${error.message}` +
        (error.params.additionalProperty ? `: ${error.params.additionalProperty}` : ""));
}

/**
 * Throws an error if the data doesn't match the schema
 */
export function validateSchema(name, data, label = name) {
    throwErrors(label, getSchemaErrors(name, data));
}

export function throwErrors(label, errors) {
    if (errors.length > 0) {
        const more = errors.length > 10 ? `\n  ... and ${errors.length - 10} more` : "";
        throw new Error(`${label} is invalid:\n  ${errors.slice(0, 10).join("\n  ")}${more}`);
    }
}
