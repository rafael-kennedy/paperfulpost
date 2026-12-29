from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.quote_create_original_type_0_disposition import QuoteCreateOriginalType0Disposition






T = TypeVar("T", bound="QuoteCreateOriginalType0")



@_attrs_define
class QuoteCreateOriginalType0:
    """ 
        Attributes:
            disposition (QuoteCreateOriginalType0Disposition):
     """

    disposition: QuoteCreateOriginalType0Disposition
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        disposition = self.disposition.value


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "disposition": disposition,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        disposition = QuoteCreateOriginalType0Disposition(d.pop("disposition"))




        quote_create_original_type_0 = cls(
            disposition=disposition,
        )


        quote_create_original_type_0.additional_properties = d
        return quote_create_original_type_0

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
