from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.signature_request_result_type_0_original_disposition import SignatureRequestResultType0OriginalDisposition
from typing import cast






T = TypeVar("T", bound="SignatureRequestResultType0Original")



@_attrs_define
class SignatureRequestResultType0Original:
    """ 
        Attributes:
            disposition (SignatureRequestResultType0OriginalDisposition):
            held_until (None | str):
     """

    disposition: SignatureRequestResultType0OriginalDisposition
    held_until: None | str
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        disposition = self.disposition.value

        held_until: None | str
        held_until = self.held_until


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "disposition": disposition,
            "held_until": held_until,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        disposition = SignatureRequestResultType0OriginalDisposition(d.pop("disposition"))




        def _parse_held_until(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        held_until = _parse_held_until(d.pop("held_until"))


        signature_request_result_type_0_original = cls(
            disposition=disposition,
            held_until=held_until,
        )


        signature_request_result_type_0_original.additional_properties = d
        return signature_request_result_type_0_original

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
