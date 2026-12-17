export type KnowledgeSource={path:string;kind:'code'|'document'|'requirement';sha256:string;fileSha256?:string;characters:number;chunks:number}
export type ProjectKnowledgeStatus={contextVersions?:Array<{id:string;name:string}>;version:string;builtAt:number;sources:KnowledgeSource[];skipped:Array<{path:string;reason:string}>;warnings:string[];chunks:number;characters:number}
export type KnowledgeMatch={source:string;line:number;text:string;sha256:string;score:number;context?:string}
export type KnowledgeFreshness={version:string|null;checkedAt:number;added:string[];modified:string[];removed:string[];unknown:string[];warnings:string[];needsUpdate:boolean;complete:boolean}
