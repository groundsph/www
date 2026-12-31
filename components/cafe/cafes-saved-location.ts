export const CAFES_SAVED_LOCATION_STYLE_ID = "cafes-saved-location-style"

export const CAFES_SAVED_LOCATION_SCRIPT = `(function(){try{var cached=sessionStorage.getItem("grounds_location");if(!cached)return;var parsed=JSON.parse(cached);if(!parsed||(!parsed.city&&!parsed.region))return;var style=document.createElement("style");style.id="${CAFES_SAVED_LOCATION_STYLE_ID}";style.textContent="[data-cafes-server-list]{display:none!important}[data-cafes-server-loading]{display:block!important}";document.head.appendChild(style)}catch(error){}})();`
