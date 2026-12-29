from enum import StrEnum

class SignatureRequestSignatureFieldsItemResultType3Type1(StrEnum):
    BLANK = "blank"
    SIGNED = "signed"
    UNCLEAR = "unclear"

    def __str__(self) -> str:
        return str(self.value)
