import { assignIds, combinePolls } from "../polls/polls.js";
import { WikipediaSource } from "./wikipedia.js";

/**
 * This source handles the wikipedia tables that only have a single region. <br>
 * It's separate from the national polls, so that a problem with one of these tables never holds those back.
 */
export class WikipediaRegionsSource extends WikipediaSource {
    getId() {
        return "wikipedia-regions";
    }

    isOptional() {
        return true;
    }

    /**
     * Gets the polls from a page. A poll that's in multiple tables is only returned once, with a result for each region
     */
    parse(html, source, config) {
        const polls = this.getTablePolls(html, source, config)
            .sort((a, b) => b.dates.end.localeCompare(a.dates.end));
        return assignIds(combinePolls([], polls), "r");
    }
}
