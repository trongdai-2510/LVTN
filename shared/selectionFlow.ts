export interface SelectionUseCase{key:string;label:string;help:string;}
export interface SelectionCondition{question_key:string;operator:'eq'|'contains';value:string|boolean;}
