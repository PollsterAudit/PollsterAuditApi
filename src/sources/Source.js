/**
 * Somewhere that we get polls from. <br>
 * A source only returns polls, it never writes files or knows about the other sources.
 *
 * @author FX
 */
export class Source {
    /**
     * @param parserVersion increase this whenever the polls returned by the parser change, otherwise locked elections
     * keep using the old ones
     */
    constructor(parserVersion) {
        this.parserVersion = parserVersion;
    }

    /**
     * Gets the id of this source, which is unique within an election
     */
    getId(source) {
        throw new Error("Method 'getId()' is missing its implementation for class: " + this.constructor.name);
    }

    /**
     * Checks if an update can continue without the polls from this source, when it fails and there are no saved polls
     */
    isOptional() {
        return false;
    }

    /**
     * Gets every part of the config that changes what this source returns. <br>
     * Saved polls are only reused if this is still the same.
     */
    getUsedConfig(source, config) {
        throw new Error("Method 'getUsedConfig()' is missing its implementation for class: " + this.constructor.name);
    }

    /**
     * Gets the polls from this source, from newest to oldest
     *
     * @param savedPolls the polls that the last update got from this source. Empty if the config or parser changed
     */
    async getPolls(source, config, savedPolls) {
        throw new Error("Method 'getPolls()' is missing its implementation for class: " + this.constructor.name);
    }
}
