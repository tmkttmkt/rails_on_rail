import { parse } from "yaml";
import formationTemplatesYaml from "../../data/vehicles/formation-templates.yaml?raw";
import type { Orientation } from "../simulation/fleet";

export interface FormationTemplateItem {
  designId: string;
  orientation: Orientation;
}

export interface FormationTemplate {
  id: string;
  name: string;
  vehicles: FormationTemplateItem[];
  compositionPolicy?: "fixed"|"reconfigurable";
  operatingComposition?: {parts:{name:string;carCount:number}[];corePartIndex:number;couplingPolicy:"fixed"|"reconfigurable"};
}

interface CatalogFile<T> {
  formatVersion: number;
  catalog: string;
  items: T[];
}

function readCatalog<T>(raw: string, expectedCatalog: string): CatalogFile<T> {
  const value: unknown = parse(raw);
  if (!value || typeof value !== "object") throw new Error(`${expectedCatalog}がオブジェクトではありません`);
  const record = value as Record<string, unknown>;
  if (record.formatVersion !== 1) throw new Error(`${expectedCatalog}の形式バージョンに対応していません`);
  if (record.catalog !== expectedCatalog) throw new Error(`${expectedCatalog}のカタログ名が一致しません`);
  if (!Array.isArray(record.items)) throw new Error(`${expectedCatalog}にitemsがありません`);
  return value as CatalogFile<T>;
}

export class FormationTemplateCatalog {
  readonly templates: FormationTemplate[];
  private readonly templatesById: Map<string, FormationTemplate>;

  constructor(templates: FormationTemplate[]) {
    this.templates = templates;
    this.templatesById = new Map();
    for (const template of templates) {
      const composition=template.operatingComposition;
      if(composition&&(!composition.parts.length||composition.parts.some(p=>!p.name||!Number.isInteger(p.carCount)||p.carCount<1)||composition.parts.reduce((n,p)=>n+p.carCount,0)!==template.vehicles.length||!Number.isInteger(composition.corePartIndex)||composition.corePartIndex<0||composition.corePartIndex>=composition.parts.length||!["fixed","reconfigurable"].includes(composition.couplingPolicy)))throw new Error("運転組成テンプレートの構成が不正です");
      if (!template.id) throw new Error("編成テンプレートにIDのない項目があります");
      if (this.templatesById.has(template.id)) throw new Error(`編成テンプレートでIDが重複しています: ${template.id}`);
      this.templatesById.set(template.id, template);
    }
  }

  getTemplate(id: string): FormationTemplate {
    const template = this.templatesById.get(id);
    if (!template) throw new Error(`完成編成テンプレートが存在しません: ${id}`);
    return template;
  }
}

const templatesData = readCatalog<FormationTemplate>(formationTemplatesYaml, "vehicle-formation-templates").items;
export const formationTemplateCatalog = new FormationTemplateCatalog(templatesData);
