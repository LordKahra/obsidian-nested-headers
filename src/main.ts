import { Plugin } from "obsidian";

const NOTE_CLASS = "header-nest";
const SECTION_CLASS = "header-nest-section";
const BODY_CLASS = "header-nest-body";
const HEADING_CLASS = "header-nest-heading";
const ORIGINAL_BLOCK_ATTRIBUTE = "data-header-nest-original";

interface OpenSection {
	level: number;
	section: HTMLElement;
	body: HTMLElement;
}

export default class HeaderNestPlugin extends Plugin {
	/**
	 * Prevent multiple postprocessor calls from rebuilding the same
	 * Reading View several times during one render.
	 */
	private queuedPreviews = new WeakSet<HTMLElement>();

	/**
	 * Stored so the original DOM can be restored if the plugin unloads.
	 */
	private processedSizers = new Set<HTMLElement>();

	onload(): void {
		this.registerMarkdownPostProcessor((element) => {
			/*
			 * Live Preview uses .markdown-source-view, so this selector
			 * inherently limits us to Reading View.
			 *
			 * It also requires the note's cssclasses property to contain
			 * "header-nest".
			 */
			const preview = element.closest<HTMLElement>(
				`.markdown-preview-view.${NOTE_CLASS}`
			);

			if (!preview) {
				return;
			}

			this.queueRebuild(preview);
		});
	}

	onunload(): void {
		for (const sizer of this.processedSizers) {
			if (sizer.isConnected) {
				this.restoreOriginalStructure(sizer);
			}
		}

		this.processedSizers.clear();
	}

	private queueRebuild(preview: HTMLElement): void {
		if (this.queuedPreviews.has(preview)) {
			return;
		}

		this.queuedPreviews.add(preview);

		window.requestAnimationFrame(() => {
			this.queuedPreviews.delete(preview);

			if (
				!preview.isConnected ||
				!preview.classList.contains(NOTE_CLASS)
			) {
				return;
			}

			const sizer = preview.querySelector<HTMLElement>(
				":scope > .markdown-preview-sizer"
			);

			if (!sizer) {
				return;
			}

			this.buildNestedSections(sizer);
		});
	}

	private buildNestedSections(sizer: HTMLElement): void {
		/*
		 * Postprocessors can run repeatedly. Flatten our previous work
		 * before rebuilding it.
		 */
		this.restoreOriginalStructure(sizer);

		const blocks = Array.from(sizer.children).filter(
			(child): child is HTMLElement => child.instanceOf(HTMLElement)
		);

		const stack: OpenSection[] = [];

		for (const block of blocks) {
			block.setAttribute(ORIGINAL_BLOCK_ATTRIBUTE, "true");

			const level = this.getHeadingLevel(block);

			/*
			 * Ordinary content belongs to the deepest currently open
			 * heading section.
			 *
			 * Content before the first heading remains at the document root.
			 */
			if (level === null) {
				const current = stack.at(-1);

				if (current) {
					current.body.appendChild(block);
				}

				continue;
			}

			/*
			 * A heading closes every previous section at the same or
			 * deeper level.
			 *
			 * Examples:
			 *
			 * H3 -> H5: H5 nests under H3.
			 * H5 -> H5: first H5 closes; second is its sibling.
			 * H5 -> H3: H5 and previous H3 close; new H3 is a sibling.
			 */
			let currentSection = stack.at(-1);

			while (
				currentSection && currentSection.level >= level) {
				stack.pop();
				currentSection = stack.at(-1);
			}

			const section = createEl("section");
			const body = createDiv();

			const headingText = this.getHeadingText(block, level);

			section.classList.add(
				SECTION_CLASS,
				`header-nest-h${level}`
			);

			section.dataset.level = String(level);
			section.dataset.heading = headingText;

			body.classList.add(BODY_CLASS);

			block.classList.add(HEADING_CLASS);

			const parent = stack.at(-1)?.body ?? sizer;

			parent.appendChild(section);
			section.appendChild(block);
			section.appendChild(body);

			stack.push({
				level,
				section,
				body,
			});
		}

		this.processedSizers.add(sizer);
	}

	private getHeadingLevel(block: HTMLElement): number | null {
		/*
		 * Primary target: Obsidian's el-h1 through el-h6 wrappers.
		 */
		for (let level = 1; level <= 6; level++) {
			if (block.classList.contains(`el-h${level}`)) {
				return level;
			}
		}

		/*
		 * Fallback in case the postprocessor receives raw heading
		 * elements rather than their normal el-hN wrappers.
		 */
		const heading = block.matches("h1, h2, h3, h4, h5, h6")
			? block
			: block.querySelector<HTMLElement>(
				":scope > h1, :scope > h2, :scope > h3, " +
				":scope > h4, :scope > h5, :scope > h6"
			);

		if (!heading) {
			return null;
		}

		const level = Number.parseInt(heading.tagName.slice(1), 10);

		return Number.isInteger(level) ? level : null;
	}

	private getHeadingText(
		block: HTMLElement,
		level: number
	): string {
		const heading = block.matches(`h${level}`)
			? block
			: block.querySelector<HTMLElement>(`:scope > h${level}`);

		return (
			heading?.getAttribute("data-heading") ??
			heading?.textContent ??
			""
		).trim();
	}

	private restoreOriginalStructure(sizer: HTMLElement): void {
		const generatedSections = Array.from(
			sizer.querySelectorAll<HTMLElement>(
				`:scope > .${SECTION_CLASS}`
			)
		);

		if (generatedSections.length === 0) {
			return;
		}

		const restoredChildren: HTMLElement[] = [];

		for (const child of Array.from(sizer.children)) {
			if (!(child.instanceOf(HTMLElement))) {
				continue;
			}

			if (child.classList.contains(SECTION_CLASS)) {
				/*
				 * querySelectorAll returns the original blocks in DOM
				 * order, including blocks inside nested sections.
				 */
				restoredChildren.push(
					...Array.from(
						child.querySelectorAll<HTMLElement>(
							`[${ORIGINAL_BLOCK_ATTRIBUTE}]`
						)
					)
				);
			} else {
				/*
				 * Preserve things before the first heading, such as the
				 * inline title or Properties display.
				 */
				restoredChildren.push(child);
			}
		}

		for (const block of restoredChildren) {
			block.removeAttribute(ORIGINAL_BLOCK_ATTRIBUTE);
			block.classList.remove(HEADING_CLASS);
		}

		sizer.replaceChildren(...restoredChildren);
		this.processedSizers.delete(sizer);
	}
}
