import axios from "axios";
import { createProxyAgents } from "./proxy.js";
import { userAgent } from "./utils.mjs";

// The page is gone, or we're sending too many requests. Using another address to get around that limit wouldn't be fair
const finalStatuses = [404, 410, 429];
// Same for this one, except that it refuses the connection instead
const limitedHosts = /(?:^|\.)archive\.org$/;

let proxy = null;

/**
 * Sets the proxy that failed requests are sent through. It's not used if either of these is missing
 */
export function setProxy({ url = process.env.WEB_PROXY_URL, token = process.env.WEB_PROXY_TOKEN } = {}) {
    proxy = url && token ? createProxyAgents({
        url, token,
        onUnavailable: () => {
            if (proxy) {
                console.warn("The web proxy isn't available, so this update continues without it");
            }
            proxy = null; // Otherwise every failed request would have to wait for it
        }
    }) : null;
}

function canUseProxy(url, error) {
    return proxy !== null && !finalStatuses.includes(error.response?.status) && error.code !== "ERR_FR_TOO_MANY_REDIRECTS" &&
        !limitedHosts.test(new URL(url).hostname);
}

/**
 * Downloads something. Some websites block the servers of GitHub, so a request that fails is sent again through the web proxy
 *
 * @param options.timeout for each try. Otherwise a stalled connection would hang until the workflow gets cancelled
 */
export async function get(url, { timeout = 60000, ...options } = {}) {
    const config = { ...options, headers: { "User-Agent": userAgent } };
    try {
        return await axios.get(url, { ...config, timeout });
    } catch (error) {
        if (!canUseProxy(url, error)) {
            throw error;
        }
        const { hostname } = new URL(url);
        try {
            const response = await axios.get(url, { ...config, ...proxy, proxy: false, signal: AbortSignal.timeout(timeout) });
            console.log(`Used the web proxy for ${hostname}`);
            return response;
        } catch (proxyError) {
            console.warn(`The web proxy couldn't get ${hostname} either: ${proxyError.response?.status ?? proxyError.code ?? "no response"}`);
            throw proxyError.response ? proxyError : error; // The page could actually be gone
        }
    }
}
