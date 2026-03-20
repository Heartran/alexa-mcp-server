import { z } from "zod";

export const colorNames = [
	"warm_white",
	"soft_white",
	"white",
	"daylight_white",
	"cool_white",
	"red",
	"crimson",
	"salmon",
	"orange",
	"gold",
	"yellow",
	"green",
	"turquoise",
	"cyan",
	"sky_blue",
	"blue",
	"purple",
	"magenta",
	"pink",
	"lavender",
];

const WHITE_COLORS = [
	"warm_white",
	"soft_white",
	"white",
	"daylight_white",
	"cool_white",
];

const ENV_SCHEMA = z.object({
	UBID_MAIN: z.string().min(1, "UBID_MAIN is required"),
	AT_MAIN: z.string().min(1, "AT_MAIN is required"),
	TZ: z.string().optional(),
});

const USER_AGENT =
	"PitanguiBridge/2.2.629941.0-[PLATFORM=Android][MANUFACTURER=samsung][RELEASE=12][BRAND=Redmi][SDK=31][MODEL=SM-S928B]";

const ALEXA_PHOENIX_ENDPOINT = "https://alexa.amazon.com/api/phoenix/state";
const ALEXA_NEXUS_ENDPOINT = "https://alexa.amazon.com/nexus/v1/graphql";

const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000;

function getCached(key) {
	const cached = cache.get(key);
	if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
		return cached.value;
	}
	return null;
}

function setCached(key, value) {
	cache.set(key, { value, timestamp: Date.now() });
}

export function getEnv() {
	const env = ENV_SCHEMA.parse(process.env);
	return {
		...env,
		TZ: env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
	};
}

export function buildAlexaHeaders(additional = {}) {
	const env = getEnv();
	const cookieString = `csrf=1; ubid-main=${env.UBID_MAIN}; at-main=${env.AT_MAIN}`;

	return {
		Cookie: cookieString,
		Csrf: "1",
		Accept: "application/json; charset=utf-8",
		"Accept-Language": "en-US",
		"User-Agent": USER_AGENT,
		...additional,
	};
}

async function parseJsonResponse(response, label) {
	const text = await response.text();
	let json = null;

	if (text) {
		try {
			json = JSON.parse(text);
		} catch {
			json = null;
		}
	}

	if (!response.ok) {
		const message = json?.error ?? json?.message ?? text ?? response.statusText;
		throw new Error(`${label} failed (${response.status}): ${message}`);
	}

	return json;
}

async function fetchJson(url, init, label) {
	const response = await fetch(url, init);
	return parseJsonResponse(response, label);
}

function parseCapabilityStates(capabilityStates = []) {
	return capabilityStates.flatMap((rawCapability) => {
		if (!rawCapability) {
			return [];
		}

		if (typeof rawCapability !== "string") {
			return [rawCapability];
		}

		try {
			return [JSON.parse(rawCapability)];
		} catch {
			return [];
		}
	});
}

export async function getAccountInfo() {
	const cacheKey = "account_info";
	const cached = getCached(cacheKey);
	if (cached) return cached;

	const data = await fetchJson(
		"https://alexa-comms-mobile-service.amazon.com/accounts",
		{
			method: "GET",
			headers: buildAlexaHeaders(),
		},
		"Fetch account info",
	);

	const accounts = Array.isArray(data) ? data : [];
	const primaryAccount = accounts.find((account) => account?.signedInUser) ?? accounts[0];

	if (!primaryAccount?.directedId) {
		throw new Error("No account found in Alexa response");
	}

	const accountInfo = {
		customerId: primaryAccount.directedId,
	};

	setCached(cacheKey, accountInfo);
	return accountInfo;
}

export async function getAlexaDevices() {
	const cacheKey = "alexa_devices";
	const cached = getCached(cacheKey);
	if (cached) return cached;

	const data = await fetchJson(
		"https://alexa.amazon.com/api/devices-v2/device?cached=true",
		{
			method: "GET",
			headers: buildAlexaHeaders({
				"Cache-Control": "no-cache",
			}),
		},
		"Fetch Alexa devices",
	);

	const devices = Array.isArray(data?.devices) ? data.devices : [];
	setCached(cacheKey, devices);
	return devices;
}

export async function getCustomerSmartHomeEndpoints() {
	const cacheKey = "customer_smart_home_endpoints";
	const cached = getCached(cacheKey);
	if (cached) return cached;

	const query = `
		query CustomerSmartHome {
			endpoints(
				endpointsQueryParams: { paginationParams: { disablePagination: true } }
			) {
				items {
					endpointId
					id
					friendlyName
					displayCategories {
						all {
							value
						}
						primary {
							value
						}
					}
					legacyIdentifiers {
						chrsIdentifier {
							entityId
						}
						dmsIdentifier {
							deviceType {
								type
								value {
									text
								}
							}
							deviceSerialNumber {
								type
								value {
									text
								}
							}
						}
					}
					legacyAppliance {
						applianceId
						applianceTypes
						friendlyName
						entityId
						mergedApplianceIds
						capabilities
						manufacturerName
						modelName
						friendlyDescription
						connectedVia
						isEnabled
						applianceNetworkState {
							reachability
							lastSeenAt
						}
					}
				}
			}
		}
	`;

	const data = await fetchJson(
		ALEXA_NEXUS_ENDPOINT,
		{
			method: "POST",
			headers: buildAlexaHeaders({
				"Content-Type": "application/json",
				"X-Amzn-Marketplace-Id": "ATVPDKIKX0DER",
				"X-Amzn-Client": "AlexaApp",
				"X-Amzn-Os-Name": "android",
			}),
			body: JSON.stringify({ query }),
		},
		"Fetch smart home endpoints",
	);

	const endpoints = Array.isArray(data?.data?.endpoints?.items) ? data.data.endpoints.items : [];
	setCached(cacheKey, endpoints);
	return endpoints;
}

export function extractEntityId(device) {
	return (
		device?.alternateIdentifiers?.legacyIdentifiers?.chrsIdentifier?.entityId ||
		device?.legacyIdentifiers?.chrsIdentifier?.entityId ||
		device?.identifier?.entityId ||
		device?.entityId ||
		device?.resource?.id ||
		device?.serialNumber ||
		null
	);
}

export function buildEndpointId(entityId) {
	if (!entityId) {
		throw new Error("Missing entityId for endpoint ID");
	}

	if (entityId.startsWith("amzn1.alexa.endpoint.")) {
		return entityId;
	}

	return `amzn1.alexa.endpoint.${entityId}`;
}

export async function getPrimaryLight() {
	const endpoints = await getCustomerSmartHomeEndpoints();
	const light = endpoints.find(
		(endpoint) => endpoint?.displayCategories?.primary?.value === "LIGHT",
	);

	if (!light) {
		throw new Error("No smart home light devices found");
	}

	return light;
}

export async function getPrimaryLightIds() {
	const light = await getPrimaryLight();
	const entityId = extractEntityId(light);

	if (!entityId) {
		throw new Error("Primary light has no entity ID");
	}

	return {
		entityId,
		endpointId: buildEndpointId(entityId),
	};
}

export async function getLightApplianceId() {
	const light = await getPrimaryLight();
	const applianceId = light?.legacyAppliance?.applianceId;

	if (!applianceId) {
		throw new Error("Primary light has no appliance ID");
	}

	return applianceId;
}

export async function getPrimaryEchoEndpoint() {
	const endpoints = await getCustomerSmartHomeEndpoints();
	const echoEndpoint = endpoints.find(
		(endpoint) => endpoint?.displayCategories?.primary?.value === "ALEXA_VOICE_ENABLED",
	);

	if (!echoEndpoint) {
		throw new Error("No Echo device found");
	}

	return echoEndpoint;
}

export async function getEchoDeviceEntityId() {
	const endpoint = await getPrimaryEchoEndpoint();
	const entityId = endpoint?.legacyIdentifiers?.chrsIdentifier?.entityId || endpoint?.entityId;

	if (!entityId) {
		throw new Error("Echo device has no entity ID");
	}

	return entityId;
}

export async function getPrimaryMediaDevice() {
	const devices = await getAlexaDevices();

	const mediaDevice =
		devices.find(
			(device) =>
				device?.online &&
				Array.isArray(device?.capabilities) &&
				device.capabilities.includes("AUDIO_PLAYER"),
		) ??
		devices.find((device) => device?.online) ??
		null;

	if (!mediaDevice) {
		throw new Error("No online Alexa devices found");
	}

	return mediaDevice;
}

async function controlLight(entityId, action, params = {}) {
	return fetchJson(
		ALEXA_PHOENIX_ENDPOINT,
		{
			method: "PUT",
			headers: buildAlexaHeaders({
				"Content-Type": "application/json; charset=utf-8",
			}),
			body: JSON.stringify({
				controlRequests: [
					{
						entityId,
						entityType: "APPLIANCE",
						parameters: {
							action,
							...params,
						},
					},
				],
			}),
		},
		"Control light",
	);
}

async function controlLightGraphQL(endpointId, operation) {
	const primaryMediaDevice = await getPrimaryMediaDevice().catch(() => null);

	const query = `
		mutation togglePowerFeatureForEndpoint($endpointId: String, $featureOperationName: FeatureOperationName!) {
			setEndpointFeatures(
				setEndpointFeaturesInput: {featureControlRequests: [{endpointId: $endpointId, featureName: power, featureOperationName: $featureOperationName}]}
			) {
				featureControlResponses {
					endpointId
					__typename
				}
				errors {
					endpointId
					code
					__typename
				}
				__typename
			}
		}
	`;

	return fetchJson(
		ALEXA_NEXUS_ENDPOINT,
		{
			method: "POST",
			headers: buildAlexaHeaders({
				"Content-Type": "application/json",
				"X-Amzn-Marketplace-Id": "ATVPDKIKX0DER",
				"X-Amzn-Client": "AlexaApp",
				"X-Amzn-Os-Name": "android",
				"X-Amzn-Devicetype-Id": primaryMediaDevice?.deviceType ?? "A2TF17PFR55MTB",
				"X-Amzn-Build-Version": "953937113",
				"X-Amzn-Os-Version": "12",
				"X-Amzn-Devicetype": "phone",
			}),
			body: JSON.stringify({
				operationName: "togglePowerFeatureForEndpoint",
				variables: {
					endpointId,
					featureOperationName: operation,
				},
				query,
			}),
		},
		"Control light via GraphQL",
	);
}

export async function isAnyLightOn() {
	try {
		const entityId = await getLightApplianceId();
		const data = await fetchJson(
			ALEXA_PHOENIX_ENDPOINT,
			{
				method: "POST",
				headers: buildAlexaHeaders({
					"Content-Type": "application/json; charset=utf-8",
				}),
				body: JSON.stringify({
					stateRequests: [
						{
							entityId,
							entityType: "APPLIANCE",
							properties: [{ namespace: "Alexa.PowerController", name: "powerState" }],
						},
					],
				}),
			},
			"Check light state",
		);

		const deviceStates = Array.isArray(data?.deviceStates) ? data.deviceStates : [];
		const capabilities = parseCapabilityStates(deviceStates[0]?.capabilityStates);
		const power = capabilities.find(
			(capability) =>
				capability?.namespace === "Alexa.PowerController" && capability?.name === "powerState",
		);

		return power ? power.value === "ON" : null;
	} catch {
		return null;
	}
}

export async function sendAnnouncement({ name, message }) {
	if (!name?.trim() || !message?.trim()) {
		throw new Error('Both "name" and "message" are required.');
	}

	if (name.length > 40) {
		throw new Error("Name must be 40 characters or fewer.");
	}

	if (message.length > 145) {
		throw new Error("Message must be 145 characters or fewer.");
	}

	const env = getEnv();
	const hour = Number(
		new Intl.DateTimeFormat("en-US", {
			hour: "numeric",
			hour12: false,
			timeZone: env.TZ,
		}).format(new Date()),
	);
	const isDay = hour >= 10 && hour < 22;

	if (!isDay) {
		const lightOn = await isAnyLightOn();
		if (lightOn === false) {
			throw new Error("All lights are off: announcement suppressed during quiet hours.");
		}
	}

	const accountInfo = await getAccountInfo();
	const data = await fetchJson(
		`https://alexa-comms-mobile-service.amazon.com/users/${accountInfo.customerId}/announcements`,
		{
			method: "POST",
			headers: buildAlexaHeaders({
				"Content-Type": "application/json; charset=utf-8",
			}),
			body: JSON.stringify({
				type: "announcement/text",
				messageText: message,
				senderFirstName: name,
				senderLastName: "",
				announcementPrefix: "",
			}),
		},
		"Send announcement",
	);

	const firstStatus = Array.isArray(data?.statuses) ? data.statuses[0] ?? {} : {};
	return {
		playbackStatus: firstStatus.playbackStatus ?? null,
		deliveredTime: firstStatus.deliveredTime ?? null,
	};
}

export async function getBedroomState() {
	const stateRequests = [];
	const addedEntityIds = new Set();

	const echoEntityId = await getEchoDeviceEntityId().catch(() => null);
	if (echoEntityId) {
		stateRequests.push({
			entityId: echoEntityId,
			entityType: "ENTITY",
		});
		addedEntityIds.add(echoEntityId);
	}

	const lightApplianceId = await getLightApplianceId().catch(() => null);
	if (lightApplianceId) {
		stateRequests.push({
			entityId: lightApplianceId,
			entityType: "APPLIANCE",
		});
		addedEntityIds.add(lightApplianceId);
	}

	const endpoints = await getCustomerSmartHomeEndpoints().catch(() => []);
	for (const endpoint of endpoints) {
		const entityId = endpoint?.legacyIdentifiers?.chrsIdentifier?.entityId || endpoint?.entityId;
		if (entityId && !addedEntityIds.has(entityId)) {
			stateRequests.push({
				entityId,
				entityType: "ENTITY",
			});
			addedEntityIds.add(entityId);
		}

		const applianceId = endpoint?.legacyAppliance?.applianceId;
		if (applianceId && !addedEntityIds.has(applianceId)) {
			stateRequests.push({
				entityId: applianceId,
				entityType: "APPLIANCE",
			});
			addedEntityIds.add(applianceId);
		}

		const mergedApplianceIds = Array.isArray(endpoint?.legacyAppliance?.mergedApplianceIds)
			? endpoint.legacyAppliance.mergedApplianceIds
			: [];
		for (const mergedId of mergedApplianceIds) {
			if (mergedId && !addedEntityIds.has(mergedId)) {
				stateRequests.push({
					entityId: mergedId,
					entityType: "APPLIANCE",
				});
				addedEntityIds.add(mergedId);
			}
		}
	}

	const devices = await getAlexaDevices().catch(() => []);
	for (const device of devices) {
		if (device?.serialNumber && device?.deviceType) {
			const bridgeEntityId = `AlexaBridge_${device.serialNumber}@${device.deviceType}_${device.serialNumber}`;
			if (!addedEntityIds.has(bridgeEntityId)) {
				stateRequests.push({
					entityId: bridgeEntityId,
					entityType: "APPLIANCE",
				});
				addedEntityIds.add(bridgeEntityId);
			}
		}
	}

	if (stateRequests.length === 0) {
		throw new Error("No Alexa devices found");
	}

	const data = await fetchJson(
		ALEXA_PHOENIX_ENDPOINT,
		{
			method: "POST",
			headers: buildAlexaHeaders({
				"Content-Type": "application/json; charset=utf-8",
			}),
			body: JSON.stringify({ stateRequests }),
		},
		"Fetch bedroom state",
	);

	const deviceStates = Array.isArray(data?.deviceStates) ? data.deviceStates : [];

	let temperature = null;
	let illuminance = null;
	let motion = null;
	let lightPower = null;
	let lightBrightness = null;
	let lightColor = null;

	for (const deviceState of deviceStates) {
		const capabilities = parseCapabilityStates(deviceState?.capabilityStates);
		for (const capability of capabilities) {
			if (!capability || typeof capability !== "object") {
				continue;
			}

			if (capability.namespace === "Alexa.TemperatureSensor" && capability.name === "temperature") {
				temperature = capability;
			} else if (
				capability.namespace === "Alexa.LightSensor" &&
				capability.name === "illuminance"
			) {
				illuminance = capability;
			} else if (
				capability.namespace === "Alexa.MotionSensor" &&
				capability.name === "detectionState"
			) {
				motion = capability;
			} else if (
				capability.namespace === "Alexa.PowerController" &&
				capability.name === "powerState"
			) {
				lightPower = capability;
			} else if (
				capability.namespace === "Alexa.BrightnessController" &&
				capability.name === "brightness"
			) {
				lightBrightness = capability;
			} else if (
				capability.namespace === "Alexa.ColorTemperatureController" &&
				capability.name === "colorTemperatureInKelvin"
			) {
				lightColor = capability;
			} else if (
				capability.namespace === "Alexa.ColorPropertiesController" &&
				capability.name === "colorProperties"
			) {
				lightColor = {
					...capability,
					value: capability.value?.name ?? null,
				};
			}
		}
	}

	let temperatureCelsius = null;
	let temperatureFahrenheit = null;

	if (temperature?.value && typeof temperature.value === "object" && "value" in temperature.value) {
		if (temperature.value.scale === "CELSIUS") {
			temperatureCelsius = temperature.value.value;
			temperatureFahrenheit = (temperature.value.value * 9) / 5 + 32;
		} else if (temperature.value.scale === "FAHRENHEIT") {
			temperatureFahrenheit = temperature.value.value;
			temperatureCelsius = ((temperature.value.value - 32) * 5) / 9;
		}
	}

	return {
		temperature: {
			celsius: temperatureCelsius,
			fahrenheit: temperatureFahrenheit,
		},
		illuminance: illuminance?.value ?? null,
		motion: {
			detected: motion ? motion.value === "DETECTED" : false,
			timestamp: motion?.timeOfSample ?? null,
		},
		light: {
			on: lightPower ? lightPower.value === "ON" : false,
			brightness: lightBrightness?.value ?? 0,
			color: lightColor?.value ?? null,
		},
		lastUpdate: new Date().toISOString(),
		summary: `Temperature: ${temperatureFahrenheit ? `${Math.round(temperatureFahrenheit)}F` : "N/A"}, Illuminance: ${illuminance?.value ?? "N/A"} lux, Motion: ${motion ? (motion.value === "DETECTED" ? "Detected" : "Not detected") : "N/A"}, Light: ${lightPower ? (lightPower.value === "ON" ? "On" : "Off") : "Off"}`,
		deviceStates: deviceStates.map((deviceState) => ({
			entityId: deviceState?.entity?.entityId ?? "unknown",
			name: deviceState?.entity?.entityType ?? "unknown",
			value: parseCapabilityStates(deviceState?.capabilityStates),
			timestamp: new Date().toISOString(),
		})),
	};
}

export async function listLights() {
	const endpoints = await getCustomerSmartHomeEndpoints();
	const lights = endpoints
		.filter((endpoint) => endpoint?.displayCategories?.primary?.value === "LIGHT")
		.map((endpoint) => ({
			id: extractEntityId(endpoint),
			name: endpoint?.friendlyName ?? endpoint?.legacyAppliance?.friendlyName ?? "Smart Light",
			capabilities: ["power", "brightness", "color", "colorTemperature"],
		}))
		.filter((light) => light.id);

	return { lights };
}

export async function setLightPower({ id, on }) {
	const { endpointId } = await getPrimaryLightIds();
	const lightId = id ?? (await listLights()).lights[0]?.id ?? null;

	if (!lightId) {
		throw new Error("No lights found in your account");
	}

	const result = await controlLightGraphQL(endpointId, on ? "turnOn" : "turnOff");
	return {
		success: true,
		id: lightId,
		on,
		result,
	};
}

export async function setLightBrightness({ id, level }) {
	const lights = await listLights();
	const lightId = id ?? lights.lights[0]?.id ?? null;

	if (!lightId) {
		throw new Error("No lights found in your account");
	}

	const result = await controlLight(lightId, "setBrightness", {
		brightness: (level / 100).toString(),
	});

	return {
		success: true,
		id: lightId,
		brightness: level,
		result,
	};
}

export async function setLightColor({ id, mode, value }) {
	const lights = await listLights();
	const lightId = id ?? lights.lights[0]?.id ?? null;

	if (!lightId) {
		throw new Error("No lights found in your account");
	}

	let result;

	if (mode === "name" && colorNames.includes(value)) {
		if (WHITE_COLORS.includes(value)) {
			result = await controlLight(lightId, "setColorTemperature", {
				colorTemperatureName: value,
			});
		} else {
			result = await controlLight(lightId, "setColor", {
				colorName: value,
			});
		}
	} else if (mode === "tempK" && typeof value === "number") {
		result = await controlLight(lightId, "setColorTemperature", {
			colorTemperatureInKelvin: value,
		});
	} else {
		throw new Error("Unsupported color mode or value");
	}

	return {
		success: true,
		id: lightId,
		color: { mode, value },
		result,
	};
}

export async function getMusicStatus() {
	const device = await getPrimaryEchoEndpoint();
	const serialNumber =
		device?.legacyIdentifiers?.dmsIdentifier?.deviceSerialNumber?.value?.text ?? null;
	const deviceType =
		device?.legacyIdentifiers?.dmsIdentifier?.deviceType?.value?.text ?? null;

	if (!serialNumber || !deviceType) {
		return {
			isPlaying: false,
			trackName: null,
			artist: null,
			album: null,
			coverUrl: null,
			provider: null,
			mediaProgress: null,
			mediaLength: null,
			timeOfSample: new Date().toISOString(),
			trackUrl: null,
		};
	}

	const data = await fetchJson(
		`https://alexa.amazon.com/api/np/list-media-sessions?deviceSerialNumber=${encodeURIComponent(serialNumber)}&deviceType=${encodeURIComponent(deviceType)}`,
		{
			method: "GET",
			headers: buildAlexaHeaders(),
		},
		"Fetch music status",
	);

	const session = Array.isArray(data?.mediaSessionList) ? data.mediaSessionList[0] : null;
	const nowPlaying = session?.nowPlayingData ?? null;

	if (!nowPlaying) {
		return {
			isPlaying: false,
			trackName: null,
			artist: null,
			album: null,
			coverUrl: null,
			provider: null,
			mediaProgress: null,
			mediaLength: null,
			timeOfSample: new Date().toISOString(),
			trackUrl: null,
		};
	}

	const providerName = nowPlaying?.provider?.providerName ?? "";
	const provider = providerName.toLowerCase().includes("spotify") ? "spotify" : "amazon";
	const state = session?.playerState ?? nowPlaying?.playerState ?? null;

	return {
		isPlaying: state === "PLAYING",
		trackName: nowPlaying?.infoText?.title ?? null,
		artist: nowPlaying?.infoText?.subText1 ?? null,
		album: nowPlaying?.infoText?.subText2 ?? null,
		coverUrl:
			nowPlaying?.mainArt?.mediumUrl ||
			nowPlaying?.mainArt?.largeUrl ||
			nowPlaying?.mainArt?.smallUrl ||
			nowPlaying?.mainArt?.tinyUrl ||
			nowPlaying?.mainArt?.fullUrl ||
			null,
		provider,
		mediaProgress: nowPlaying?.progress?.mediaProgress ?? null,
		mediaLength: nowPlaying?.progress?.mediaLength ?? null,
		timeOfSample: new Date().toISOString(),
		trackUrl: null,
	};
}

export async function getDeviceVolumes() {
	return fetchJson(
		"https://alexa.amazon.com/api/devices/deviceType/dsn/audio/v1/allDeviceVolumes",
		{
			method: "GET",
			headers: buildAlexaHeaders({
				"Cache-Control": "no-cache",
			}),
		},
		"Fetch device volumes",
	);
}

export async function setDeviceVolume({ deviceType, dsn, volume }) {
	const volumes = await getDeviceVolumes();
	const availableVolumes = Array.isArray(volumes?.volumes) ? volumes.volumes : [];

	if (availableVolumes.length === 0) {
		throw new Error("No Alexa devices found");
	}

	const targetDevice =
		(deviceType && dsn
			? availableVolumes.find((device) => device.deviceType === deviceType && device.dsn === dsn)
			: null) ?? availableVolumes[0];

	if (!targetDevice) {
		throw new Error("Specified device not found");
	}

	const amount = volume - targetDevice.speakerVolume;

	return fetchJson(
		`https://alexa.amazon.com/api/devices/${targetDevice.deviceType}/${targetDevice.dsn}/audio/v2/speakerVolume`,
		{
			method: "PUT",
			headers: buildAlexaHeaders({
				"Content-Type": "application/json; charset=utf-8",
				"Cache-Control": "no-cache",
			}),
			body: JSON.stringify({
				dsn: targetDevice.dsn,
				deviceType: targetDevice.deviceType,
				amount,
				volume: targetDevice.speakerVolume,
				muted: false,
				synchronous: true,
			}),
		},
		"Set device volume",
	);
}

export async function adjustDeviceVolume({ deviceType, dsn, amount }) {
	const volumes = await getDeviceVolumes();
	const availableVolumes = Array.isArray(volumes?.volumes) ? volumes.volumes : [];

	if (availableVolumes.length === 0) {
		throw new Error("No Alexa devices found");
	}

	const targetDevice =
		(deviceType && dsn
			? availableVolumes.find((device) => device.deviceType === deviceType && device.dsn === dsn)
			: null) ?? availableVolumes[0];

	if (!targetDevice) {
		throw new Error("Specified device not found");
	}

	return fetchJson(
		`https://alexa.amazon.com/api/devices/${targetDevice.deviceType}/${targetDevice.dsn}/audio/v2/speakerVolume`,
		{
			method: "PUT",
			headers: buildAlexaHeaders({
				"Content-Type": "application/json; charset=utf-8",
				"Cache-Control": "no-cache",
			}),
			body: JSON.stringify({
				dsn: targetDevice.dsn,
				deviceType: targetDevice.deviceType,
				amount,
				volume: targetDevice.speakerVolume,
				muted: false,
				synchronous: true,
			}),
		},
		"Adjust device volume",
	);
}

export async function getAllSensorData() {
	const bedroom = await getBedroomState();

	return {
		temperature: {
			celsius: bedroom.temperature?.celsius ?? null,
			fahrenheit: bedroom.temperature?.fahrenheit ?? null,
			reading:
				bedroom.temperature?.fahrenheit && bedroom.temperature?.celsius
					? `${Math.round(bedroom.temperature.fahrenheit)}F (${Math.round(bedroom.temperature.celsius)}C)`
					: "Not available",
		},
		illuminance: {
			value: bedroom.illuminance ?? null,
			reading: bedroom.illuminance ? `${bedroom.illuminance} lux` : "Not available",
		},
		motion: {
			detected: bedroom.motion?.detected ?? false,
			timestamp: bedroom.motion?.timestamp ?? null,
			reading: bedroom.motion?.detected ? "Motion detected" : "No motion detected",
		},
		light: {
			on: bedroom.light?.on ?? false,
			brightness: bedroom.light?.brightness ?? 0,
			reading: `Light is ${bedroom.light?.on ? "ON" : "OFF"}${bedroom.light?.brightness ? ` at ${bedroom.light.brightness}%` : ""}`,
		},
		summary: bedroom.summary,
		lastUpdate: bedroom.lastUpdate,
	};
}

export async function listSmartHomeDevices() {
	const endpoints = await getCustomerSmartHomeEndpoints();
	const devices = endpoints.map((endpoint) => ({
		endpointId: endpoint?.endpointId ?? null,
		friendlyName: endpoint?.friendlyName ?? "Unknown Device",
		category: endpoint?.displayCategories?.primary?.value ?? "UNKNOWN",
		allCategories: Array.isArray(endpoint?.displayCategories?.all)
			? endpoint.displayCategories.all.map((category) => category?.value).filter(Boolean)
			: [],
		deviceType: endpoint?.legacyIdentifiers?.dmsIdentifier?.deviceType?.value?.text ?? null,
		serialNumber:
			endpoint?.legacyIdentifiers?.dmsIdentifier?.deviceSerialNumber?.value?.text ?? null,
		entityId: endpoint?.legacyIdentifiers?.chrsIdentifier?.entityId ?? null,
		applianceId: endpoint?.legacyAppliance?.applianceId ?? null,
		manufacturerName: endpoint?.legacyAppliance?.manufacturerName ?? null,
		modelName: endpoint?.legacyAppliance?.modelName ?? null,
		description: endpoint?.legacyAppliance?.friendlyDescription ?? null,
		connectedVia: endpoint?.legacyAppliance?.connectedVia ?? null,
		isEnabled: endpoint?.legacyAppliance?.isEnabled ?? null,
		reachability: endpoint?.legacyAppliance?.applianceNetworkState?.reachability ?? null,
		capabilities: Array.isArray(endpoint?.legacyAppliance?.capabilities)
			? endpoint.legacyAppliance.capabilities
					.map((capability) => capability?.interfaceName || capability?.name || capability)
					.filter(Boolean)
			: [],
		lastSeen: endpoint?.legacyAppliance?.applianceNetworkState?.lastSeenAt
			? new Date(endpoint.legacyAppliance.applianceNetworkState.lastSeenAt).toISOString()
			: null,
	}));

	return {
		summary: {
			totalDevices: devices.length,
			devicesByCategory: devices.reduce((acc, device) => {
				acc[device.category] = (acc[device.category] ?? 0) + 1;
				return acc;
			}, {}),
			onlineDevices: devices.filter((device) => device.reachability === "REACHABLE").length,
		},
		devices,
		lastUpdate: new Date().toISOString(),
	};
}

export async function getDndStatus() {
	const data = await fetchJson(
		"https://alexa.amazon.com/api/dnd/device-status-list",
		{
			method: "GET",
			headers: buildAlexaHeaders({
				"Cache-Control": "no-cache",
			}),
		},
		"Fetch DND status",
	);

	const devices = Array.isArray(data?.doNotDisturbDeviceStatusList)
		? data.doNotDisturbDeviceStatusList.map((device) => ({
				deviceSerialNumber: device.deviceSerialNumber,
				deviceType: device.deviceType,
				dndEnabled: device.enabled,
			}))
		: [];

	return {
		devices,
		totalDevices: devices.length,
		enabledCount: devices.filter((device) => device.dndEnabled).length,
		lastUpdate: new Date().toISOString(),
	};
}

export async function setDndStatus({ deviceSerialNumber, deviceType, enabled }) {
	let serial = deviceSerialNumber;
	let type = deviceType;

	if (!serial || !type) {
		const endpoint = await getPrimaryEchoEndpoint();
		serial = endpoint?.legacyIdentifiers?.dmsIdentifier?.deviceSerialNumber?.value?.text ?? null;
		type = endpoint?.legacyIdentifiers?.dmsIdentifier?.deviceType?.value?.text ?? null;
	}

	if (!serial || !type) {
		throw new Error("No Echo device found for DND control");
	}

	const data = await fetchJson(
		"https://alexa.amazon.com/api/dnd/status",
		{
			method: "PUT",
			headers: buildAlexaHeaders({
				"Content-Type": "application/json; charset=utf-8",
				"Cache-Control": "no-cache",
				"X-Amzn-Requestid": crypto.randomUUID(),
				"X-Amzn-Alexa-App":
					"eyJhcHBJZCI6ImFtem4xLmFwcGxpY2F0aW9uLmQ4MjQ4YzcxMWU4ODRlN2JhZjk5ZTZiMzdjN2MyOGIwIiwidmVyc2lvbiI6IjEuMCIsImFwcFZlcnNpb24iOiIyMDIyLjEwLjEwIn0=",
			}),
			body: JSON.stringify({
				deviceSerialNumber: serial,
				deviceType: type,
				enabled,
			}),
		},
		"Set DND status",
	);

	return {
		deviceSerialNumber: data?.deviceSerialNumber ?? serial,
		deviceType: data?.deviceType ?? type,
		dndEnabled: data?.enabled ?? enabled,
		success: true,
		message: `DND ${enabled ? "enabled" : "disabled"} successfully`,
		lastUpdate: new Date().toISOString(),
	};
}
