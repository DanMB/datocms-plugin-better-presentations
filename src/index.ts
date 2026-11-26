import {
	type BuildItemPresentationInfoCtx,
	connect,
	Field,
	isItemPresentationInfo,
	type Item,
} from 'datocms-plugin-sdk';

// Loading fields updates ctx, which makes Dato re-run buildItemPresentationInfo, so only load them once per model.
// shortcut: field config changes need a page reload, upgrade to a TTL if that bites.
const modelFieldsCache = new Map<string, Promise<Field[]>>();

const loadModelFields = (itemTypeId: string, ctx: BuildItemPresentationInfoCtx) => {
	let promise = modelFieldsCache.get(itemTypeId);
	if (!promise) {
		promise = ctx.loadItemTypeFields(itemTypeId).catch(e => {
			modelFieldsCache.delete(itemTypeId);
			throw e;
		});
		modelFieldsCache.set(itemTypeId, promise);
	}
	return promise;
};

// Localized fields hold { [locale]: value }, so read the main locale
const getValue = (field: Field | undefined, item: Item, ctx: BuildItemPresentationInfoCtx) => {
	if (!field) return;
	const value = item.attributes[field.attributes.api_key];
	return field.attributes.localized
		? (value as Record<string, unknown> | null)?.[ctx.site.attributes.locales[0]]
		: value;
};

// Dato stores JSON field values as strings; invalid JSON is ignored
const parseJson = (value: unknown) => {
	if (typeof value !== 'string') return value;
	try {
		return JSON.parse(value);
	} catch {
		return undefined;
	}
};

connect({
	manualFieldExtensions() {
		return [
			// Set a custom URL for preview image
			{
				id: 'BetterPresentation__Image',
				name: 'Better presentation - image',
				type: 'addon',
				fieldTypes: ['string'],
			},
			// Will make HTML text blocks have an actual title
			{
				id: 'BetterPresentation__BlockText',
				name: 'Better presentation - text block',
				type: 'addon',
				fieldTypes: ['text'],
			},
			// Allow for completely custom presentation object
			{
				id: 'BetterPresentation__Custom',
				name: 'Better presentation - custom',
				type: 'addon',
				fieldTypes: ['json'],
			},
		];
	},

	async buildItemPresentationInfo(item: Item, ctx: BuildItemPresentationInfoCtx) {
		const itemTypeId = item.relationships.item_type.data.id;
		const modelFields = await loadModelFields(itemTypeId, ctx);
		const valueOf = (field: Field | undefined) => getValue(field, item, ctx);
		const pluginValue = (extensionId: string) =>
			valueOf(
				modelFields.find(f =>
					f.attributes.appearance.addons.some(a => a.id === ctx.plugin.id && a.field_extension === extensionId)
				)
			);

		// A valid custom JSON presentation wins over everything else
		const custom = parseJson(pluginValue('BetterPresentation__Custom'));
		if (isItemPresentationInfo(custom)) return custom;

		// DOMParser strips tags and decodes entities like &amp; without running scripts
		const html = pluginValue('BetterPresentation__BlockText') as string | undefined;
		let title = html && new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim();
		const imageUrl = (pluginValue('BetterPresentation__Image') as string | undefined) || undefined;

		// Nothing set, so DatoCMS uses its default presentation
		if (!title && !imageUrl) return undefined;

		// Only an image: try the model's title field, then common title fields, then the ID
		if (!title) {
			const titleFieldId = ctx.itemTypes[itemTypeId]?.relationships.title_field.data?.id;
			const byApiKey = (key: string) => modelFields.find(f => f.attributes.api_key === key);
			title = (valueOf(modelFields.find(f => f.id === titleFieldId)) ??
				valueOf(byApiKey('title')) ??
				valueOf(byApiKey('name')) ??
				item.id) as string;
		}

		console.info({ title, imageUrl });

		return { title, imageUrl };
	},
});
