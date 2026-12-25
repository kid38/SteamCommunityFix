
// ==UserScript==
// @name         Steam Community - Fix Missing Game Capsules
// @namespace    steam-community-fixes
// @version      0.5
// @description  Restore missing game and package artwork
// @match        https://steamcommunity.com/*
// @grant        GM_xmlhttpRequest
// @connect      api.steampowered.com
// ==/UserScript==

(function () {
    'use strict';

    const profileAssetsCache = new Map();
    const capsuleCache = new Map();

    // PROFILE ARTWORK

    function getProfileAssets(appid) {
        if (profileAssetsCache.has(appid)) {
            return profileAssetsCache.get(appid);
        }

        const promise = new Promise((resolve, reject) => {
            const request = {
                ids: [{ appid: Number(appid) }],
                context: {
                    language: 'english',
                    country_code: 'US',
                    steam_realm: 1
                },
                data_request: {
                    include_assets: true
                }
            };

            const url =
                'https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=' +
                encodeURIComponent(JSON.stringify(request));

            GM_xmlhttpRequest({
                method: 'GET',
                url,

                onload(response) {
                    try {
                        const json = JSON.parse(response.responseText);

                        const item = json.response?.store_items?.find(
                            game => Number(game.appid || game.id) === Number(appid)
                        );

                        if (item?.assets?.header &&
                            item.assets.asset_url_format) {
                            resolve(item.assets);
                            return;
                        }

                        // Fallback for delisted/unavailable games.
                        resolve({
                            header: 'header.jpg',
                            library_capsule: 'capsule_231x87.jpg',
                            asset_url_format:
                                `steam/apps/${appid}/\${FILENAME}`
                        });

                    } catch (error) {
                        reject(error);
                    }
                },

                onerror() {
                    reject(new Error('Steam API request failed'));
                }
            });
        });

        profileAssetsCache.set(appid, promise);
        promise.catch(() => profileAssetsCache.delete(appid));

        return promise;
    }

    function fixProfileArtwork(img) {
        const picture = img.closest('picture');
        const link = picture?.closest('a');

        if (!picture || !link || img.dataset.profileFixInstalled) {
            return;
        }

        const match = link.href.match(/\/app\/(\d+)/);
        if (!match) return;

        const appid = match[1];
        const source = picture.querySelector('source');

        const imgSrc = img.getAttribute('src') || '';
        const sourceSrc = source?.getAttribute('srcset') || '';

        if (!imgSrc.startsWith('data:image/') &&
            !sourceSrc.startsWith('data:image/')) {
            return;
        }

        img.dataset.profileFixInstalled = 'true';

        getProfileAssets(appid)
            .then(assets => {
                function makeUrl(filename) {
                    const path = assets.asset_url_format.replace(
                        '${FILENAME}',
                        filename
                    );

                    return path.startsWith('http')
                        ? path
                        : 'https://shared.akamai.steamstatic.com/store_item_assets/' + path;
                }

                img.src = makeUrl(assets.header);

                const title = picture.parentElement.querySelector(':scope > span');
                if (title) {
                    title.style.display = 'none';
                }

                if (source && assets.library_capsule) {
                    source.srcset = makeUrl(assets.library_capsule);
                }
            })
            .catch(error => {
                console.warn('[Steam Profile Fix] Could not restore artwork:', appid, error);
            });
    }

    // FRIEND ACTIVITY ARTWORK

    function getHashedCapsule(type, id) {
        const cacheKey = `${type}:${id}`;

        if (capsuleCache.has(cacheKey)) {
            return capsuleCache.get(cacheKey);
        }

        const promise = new Promise((resolve, reject) => {
            const request = {
                ids: [{ [type]: Number(id) }],
                context: {
                    language: 'english',
                    country_code: 'US',
                    steam_realm: 1
                },
                data_request: {
                    include_assets: true
                }
            };

            const url =
                'https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=' +
                encodeURIComponent(JSON.stringify(request));

            GM_xmlhttpRequest({
                method: 'GET',
                url,

                onload(response) {
                    try {
                        const json = JSON.parse(response.responseText);

                        const item = json.response?.store_items?.find(
                            entry => Number(
                                type === 'appid'
                                    ? (entry.appid ?? entry.id)
                                    : entry.id
                            ) === Number(id)
                        );

                        const assets = item?.assets;

                        if (!assets?.small_capsule ||
                            !assets?.asset_url_format) {
                            throw new Error('Capsule metadata unavailable');
                        }

                        const path = assets.asset_url_format.replace(
                            '${FILENAME}',
                            assets.small_capsule
                        );

                        resolve(
                            'https://shared.akamai.steamstatic.com/store_item_assets/' + path
                        );

                    } catch (error) {
                        reject(error);
                    }
                },

                onerror() {
                    reject(new Error('Steam API request failed'));
                }
            });
        });

        capsuleCache.set(cacheKey, promise);
        promise.catch(() => capsuleCache.delete(cacheKey));

        return promise;
    }

    function fixCapsule(link) {
        const img = link.querySelector('img');

        if (!img || img.dataset.capsuleFixInstalled) return;

        const appid = link.dataset.appid;
        const packageMatch = link.href.match(/\/sub\/(\d+)/);
        const packageid = packageMatch?.[1];

        const type = appid ? 'appid' : packageid ? 'packageid' : null;
        const id = appid || packageid;

        if (!type || !id) return;

        img.dataset.capsuleFixInstalled = 'true';

        const original = img.getAttribute('src');

        const standard = type === 'appid'
            ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${id}/capsule_231x87.jpg`
            : null;

        let stage = 'original';

        function tryHashedCapsule() {
            if (stage === 'hashed') return;
            stage = 'hashed';

            getHashedCapsule(type, id)
                .then(url => {
                    img.src = url;
                })
                .catch(error => {
                    console.warn('[Steam Capsule Fix] Could not find artwork:', type, id, error);
                });
        }

        function handleError() {
            if (stage === 'original' && standard) {
                stage = 'standard';

                if (original !== standard) {
                    img.src = standard;
                    return;
                }
            }

            tryHashedCapsule();
        }

        img.addEventListener('error', handleError);

        if (!original) {
            if (standard) {
                img.src = standard;
            } else {
                tryHashedCapsule();
            }
        } else if (img.complete && img.naturalWidth === 0) {
            handleError();
        }
    }

    // PAGE SCANNING

    function scanPage() {
        document.querySelectorAll(
            '.blotter_gamepurchase_logo'
        ).forEach(fixCapsule);

        document.querySelectorAll(
            'a[href*="store.steampowered.com/app/"] picture img'
        ).forEach(fixProfileArtwork);
    }

    scanPage();

    const observer = new MutationObserver(scanPage);
    observer.observe(document.body, {
        childList: true,
        subtree: true
    });

})();
