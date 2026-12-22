import axios from "axios";
import { getJsonFile } from "./utils.mjs";

// Discord doesn't allow more than 4096 characters per embed, and 6000 for the whole message
const maxLength = 4000;
const maxTotalLength = 5500;

// The kinds of alerts, in the order that they're shown
const types = {
    "pollster": { title: "New Pollsters", content: "<@&1363180448825606234>" },
    "source": { title: "Sources that stopped working" },
    "poll": { title: "Skipped polls" },
    "conflict": { title: "Polls that don't match" }
};

function createEmbed(type, alerts, maxLength) {
    let description = "";
    for (const [i, alert] of alerts.entries()) {
        const line = `• ${alert.text}\n`;
        if (description.length + line.length > maxLength) {
            description += `... and ${alerts.length - i} more`;
            break;
        }
        description += line;
    }
    return { "title": types[type].title, "color": 14022436, "description": description.trim() };
}

function createMessage(alerts) {
    const found = Object.keys(types).filter(type => alerts.some(alert => alert.type === type));
    const length = Math.min(maxLength, Math.floor(maxTotalLength / found.length));
    return {
        username: "Auditor",
        avatar_url: "https://pollsteraudit.ca/assets/favicon/PollsterAudit_Logo.png",
        content: found.map(type => types[type].content ?? "").join("").trim(),
        embeds: found.map(type => createEmbed(type, alerts.filter(alert => alert.type === type), length))
    };
}

/**
 * Sends the alerts to Discord, except for the ones that the last update already sent.
 *
 * @param alerts a list of objects with a type, a text, and an id which stays the same for as long as the problem exists
 * @param sentPath the file with the ids that the last update saved
 * @return the ids to save. Problems which are gone aren't in there, so they're sent again if they come back
 */
export async function sendAlerts(alerts, sentPath, webhook = process.env.ALERTS_DISCORD_WEBHOOK) {
    const getId = alert => `${alert.type}:${alert.id}`;
    const sent = new Set(getJsonFile(sentPath, []));
    const ids = [...new Set(alerts.map(getId))].sort();
    const newAlerts = alerts.filter((alert, i) => !sent.has(getId(alert)) &&
        alerts.findIndex(other => getId(other) === getId(alert)) === i);
    if (newAlerts.length === 0) {
        return ids;
    }
    newAlerts.forEach(alert => console.warn(`Alert - ${types[alert.type].title}: ${alert.text}`));
    if (!webhook) {
        console.error("Unable to send alerts to discord. Webhook isn't set!");
        return ids;
    }
    try {
        await axios.post(webhook, createMessage(newAlerts), { timeout: 30000 });
        return ids;
    } catch (error) {
        // Discord being down shouldn't prevent the api from updating.
        // Only log the message, since the full error contains the webhook url
        console.error("Unable to send alerts to discord: " + error.message);
        // Don't save these as sent, so that the next run tries to send them again
        const failed = new Set(newAlerts.map(getId));
        return ids.filter(id => !failed.has(id));
    }
}
