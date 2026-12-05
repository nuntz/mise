# Clearing removed and deleted Recipe photos from the service worker's photo cache

The service worker's photo cache (`mise-photos-1`, ADR 0010) keeps one entry per Recipe photo it has fetched. It drops a Recipe's entry only when it fetches a new key for that Recipe (a new `v`) or gets a 404 for that Recipe's photo. Mise does not clear the cache in any other way.

So two kinds of entry stay on a device once it has shown the photo:

- **A removed photo.** `DELETE …/recipes/<id>/photo` goes straight to the network, so the service worker never sees it. The entry goes only if that Recipe later gets a new photo.
- **A deleted Recipe's photo.** Deleting a Recipe is a tool call over the WebSocket, which the service worker can't see, and a Recipe's id is never used again. Nothing ever asks for that path again, so the entry never goes.

## Why this is out of scope

These entries are never shown: no Recipe the page renders names their URL. All they cost is storage on the device. Photos are stored as uploaded (up to 10 MB, usually a few MB from a phone), and the total only grows by one photo for each Recipe whose photo is removed or that is deleted with a photo, on each device that showed it.

Clearing them properly would take more than catching the `DELETE`:

- The service worker answering `DELETE` itself only cleans the device that removed the photo. That breaks #263's rule that `PUT` and `DELETE` pass through untouched, and still misses deleted Recipes.
- The page clearing the cache after `removePhoto` spreads the cache's name to a second place, and still misses other devices and deleted Recipes.
- Only a sweep catches every case: the page or the worker compares the cache with the Recipes and keys the Household has now and drops the rest. That gives the cache a second owner and gives `bun run check:photo-cache` more to hold.

The photo cache exists to save downloads (#263), not storage. A few megabytes per removed photo or deleted Recipe, which the browser can evict anyway, don't justify a second owner of the cache.

Reconsider this if a device's storage for Mise becomes a problem in practice, for example if Safari evicts the app shell or the offline copy because of the photo cache, or if photos start being kept at full size in bulk.

## Prior requests

- #266: "A removed Recipe photo stays in the service worker's photo cache"
