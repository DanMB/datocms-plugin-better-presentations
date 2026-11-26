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

const getPluginField = (id: string, fields: Field[], ctx: BuildItemPresentationInfoCtx) => {
	return fields.find(f => f.attributes.appearance.addons.some(a => a.id === ctx.plugin.id && a.field_extension === id));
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

		// if there is a custom field, return that and ignore everything else
		const customValue = getValue(getPluginField('BetterPresentation__Custom', modelFields, ctx), item, ctx);
		if (customValue) {
			// Dato stores JSON field values as strings; invalid or title-less JSON falls through to the other fields
			let parsed: unknown = customValue;
			if (typeof customValue === 'string') {
				try {
					parsed = JSON.parse(customValue);
				} catch {}
			}
			if (isItemPresentationInfo(parsed)) return parsed;
		}

		let title: string | undefined;
		let imageUrl: string | undefined;

		// if there is a text block field, use that as the title
		const html = getValue(getPluginField('BetterPresentation__BlockText', modelFields, ctx), item, ctx) as
			string | undefined;
		// DOMParser strips tags and decodes entities like &amp; without running scripts
		const textValue = html && new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim();
		if (textValue) title = textValue;

		// if there is an image field, use that as the image
		const imageField = getPluginField('BetterPresentation__Image', modelFields, ctx);
		console.info('imageField', imageField);
		const imageValue = getValue(imageField, item, ctx) as string | undefined;
		if (imageValue) imageUrl = imageValue;

		// if there is no title or image, return undefined, which will make DatoCMS use the default presentation
		if (!title && !imageUrl) {
			return undefined;
		}

		// We need a title, but we've only gotten an image, so we'll try some fields
		if (!title) {
			// get the hooked up title field, if this is set it will always be correct, but it's not always set
			// so we'll try some other fields if it's not
			const titleFieldId = ctx.itemTypes[itemTypeId]?.relationships.title_field.data?.id;
			const byApiKey = (key: string) => modelFields.find(f => f.attributes.api_key === key);
			title = (getValue(
				modelFields.find(f => f.id === titleFieldId),
				item,
				ctx
			) ??
				getValue(byApiKey('title'), item, ctx) ??
				getValue(byApiKey('name'), item, ctx) ??
				item.id) as string;
		}
		console.info('imageUrl', imageUrl);

		return {
			title,
			imageUrl,
		};
	},
});
